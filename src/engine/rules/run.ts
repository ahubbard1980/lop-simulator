import { canPayResonance, cardsInZone, payResonance, playerName, pushLog, sendToDustrealm, tallyOf } from '../boardOps';
import { creatureTypesOf, isCreature } from '../creatureTypes';
import { Fx, lordOf, other, type Pick as CardPick } from '../effects';
import { ascendNowFor, checkPicks, ctxOf } from '../pending';
import { rollDie, seededShuffle } from '../rng';
import { protectionOf, silenced, staticsOn, statsOf } from '../stats';
import type { Ask, CardInstance, Doing, GameState, Pending, PlayerId } from '../types';
import { castFree, tidyCast } from './cast';
import { bestDivision, divisionProblem } from './combat';
import { emit, snap } from './events';
import { noteResolved } from './shown';
import { damageSwapFor, swapAmount, spendSwap, addLink } from './lasting';
import { answerSpecial, cannot, chooserFor, performSpecial } from './special';
import { gainLife, hurt, type Hit } from './damage';
import { asksNow, hostFor, howMany, isCardItem, known, legalFor, missing, noTriggeredFocus, pickFor, turnsOn, viewOf, type CardItem } from './legal';
import { banish, conjure, copyOf, destroy, die, enterField, takeControl, toHand } from './moves';
import type { Effect, Filter, Who } from './parts';
import { countersOn, holds, matches, valueOf } from './truth';

// Carrying out what a card says.
//
// A spell or ability is an entry in GameState.pending (the stack, top first)
// with a `doing`: the list of what it still has to do. It's announced —
// choices made, then its cost paid — waits for the other player's answer, and
// then resolves, one effect at a time. Whenever it needs a decision it stops
// with an `ask`; the answer (CHOOSE) sets it going again. flow.ts keeps
// things moving in between.
//
// This knows the parts in parts.ts and nothing about any card.

type Todo = Effect;

export function makeItem(id: string, player: PlayerId, source: CardInstance, kind: Doing['kind'], text: string, todo: Todo[], more: Partial<Doing> = {}): CardItem {
  return {
    id,
    player,
    cardId: source.id,
    ability: 'card',
    stage: 'choose',
    who: player,
    doing: { phase: 'announce', kind, source: snap(source), text, todo: [...todo], plan: [], it: [], made: [], tally: {}, chose: [], ...(source.attachedTo ? { host: source.attachedTo } : {}), ...more },
  };
}

export const seatOf = (draft: GameState, id: string) => draft.pending?.findIndex((p) => p.id === id) ?? -1;
const seat = seatOf;
export function drop(draft: GameState, id: string) {
  const i = seat(draft, id);
  if (i >= 0) draft.pending!.splice(i, 1);
  if (!draft.pending?.length) delete draft.pending;
}

// ---------- Asking ----------

/** A fresh name for each thing it asks, so an answer can't land on the next question. */
function rename(item: CardItem) {
  const [base, n] = item.id.split('#');
  item.id = `${base}#${Number(n ?? 0) + 1}`;
}

export function ask(item: CardItem, what: Ask, who: PlayerId = item.player) {
  rename(item);
  item.stage = 'choose';
  item.who = who;
  item.doing.ask = what;
}

/** The choice of cards this item is waiting for, if it's waiting for one. */
export function pickOf(state: GameState, item: CardItem): CardPick | null {
  const { ask: a, todo, cost } = item.doing;
  if (!a || (a.kind !== 'cards' && a.kind !== 'divide')) return null;
  const mine = cardsOf(state, item.player);
  if (a.cost === 'reassemble') {
    const n = cost!.reassemble!;
    return { prompt: `Reassemble ${n}: choose ${n === 1 ? 'a creature card' : `${n} creature cards`} in your Dustrealm to banish`, min: n, max: n, list: true, legal: () => mine.filter((c) => c.zone === 'dustrealm' && isCreature(c) && c.id !== item.cardId) };
  }
  if (a.cost === 'sacrifice') {
    const what = cost!.sacrifice as Filter;
    return { prompt: a.prompt, min: 1, max: 1, legal: () => mine.filter((c) => matches(viewOf(state, item), c, what)) };
  }
  if (a.division) {
    const d = a.division;
    const start = Object.entries(bestDivision(d)).flatMap(([id, n]) => Array<string>(n).fill(id));
    return {
      prompt: a.prompt,
      min: d.total,
      max: d.total,
      each: () => d.total,
      unit: 'damage',
      free: true,
      legal: () => [...d.among, ...(d.through ? [d.through] : [])].map((id) => state.cards[id]).filter(Boolean),
      fits: (ids) => divisionProblem(state, d, ids),
      start,
      wait: true,
    };
  }
  if (a.among) return { prompt: a.prompt, min: a.min ?? 1, max: a.max ?? 1, legal: () => a.among!.map((id) => state.cards[id]).filter(Boolean) };
  const e = todo[0];
  if (e?.do !== 'choose') return null;
  const pick = pickFor(state, item, e);
  // What becomes of them is the question: "Discard two cards", not "Choose two cards in your hand".
  if (todo[1]?.do === 'discardIt') pick.prompt = pick.prompt.replace(/^Choose /, 'Discard ').replace(/ in your hand$/, '');
  return pick;
}

const cardsOf = (state: GameState, player: PlayerId) => Object.values(state.cards).filter((c) => c.owner === player).sort((a, b) => a.zoneIndex - b.zoneIndex);

/** Resonance already spoken for by its cost, when choosing something adds to it. */
export const spareOf = (item: CardItem): number => (item.doing.phase === 'announce' && !item.doing.free ? (item.doing.cost?.resonance ?? 0) : 0);

/** A choice of cards comes up: made on its own if there's nothing to decide, asked otherwise. True once it's settled. */
function choose(draft: GameState, item: CardItem, e: Extract<Effect, { do: 'choose' }>): 'settled' | 'asked' | 'gone' {
  const { doing: d } = item;
  const legal = legalFor(draft, item, e);
  const n = howMany(draft, item, e);
  const { aim } = d;
  if (aim && d.phase === 'announce' && legal.some((c) => c.id === aim) && n === 1) {
    delete d.aim;
    const extra = protects(draft, item, aim);
    if (!extra || canPayResonance(draft, item.player, spareOf(item) + extra)) {
      addCost(draft, item, extra);
      take(draft, item, e, [aim]);
      return 'settled';
    }
  }
  if (!legal.length || n === 0) {
    // A trigger with nothing it needs to choose doesn't go on the stack.
    if (d.phase === 'announce' && d.kind === 'triggered' && !e.upTo && n > 0) {
      drop(draft, item.id);
      return 'gone';
    }
    take(draft, item, e, []);
    return 'settled';
  }
  const players = e.what.kinds.length === 1 && e.what.kinds[0] === 'enemy';
  const forced = !e.upTo && !e.share && legal.length <= n && (players || d.kind === 'triggered' || d.phase === 'resolve') && !legal.some((c) => protects(draft, item, c.id));
  if (forced) {
    take(draft, item, e, legal.map((c) => c.id));
    return 'settled';
  }
  ask(item, { kind: 'cards', prompt: '', ...(e.may ? { may: true } : {}) }, e.by === 'enemy' ? other(item.player) : item.player);
  return 'asked';
}

const protects = (state: GameState, item: CardItem, id: string) => (state.cards[id]?.owner !== item.player && state.cards[id]?.zone !== 'nexusLord' ? protectionOf(state, state.cards[id]) : 0);

/** Protection: what it chose costs more. Added to its cost, or paid there and then. */
function addCost(draft: GameState, item: CardItem, extra: number) {
  if (!extra) return;
  const d = item.doing;
  if (d.phase === 'announce' && d.kind !== 'triggered') {
    d.cost = { focus: 0, ...d.cost, resonance: (d.cost?.resonance ?? 0) + extra };
    d.tally.protection = (d.tally.protection ?? 0) + extra;
  } else {
    payResonance(draft, item.player, extra);
    pushLog(draft, item.player, `${playerName(draft, item.player)} pays ${extra} more Resonance for Protection`);
  }
}

/** This is what was chosen. */
function take(draft: GameState, item: CardItem, e: Extract<Effect, { do: 'choose' }>, ids: string[]) {
  const d = item.doing;
  d.todo.shift();
  d.it = ids;
  d.seen = ids.map((id) => draft.cards[id]).filter(Boolean).map(snap);
  if (d.phase === 'announce') {
    d.chose.push(...ids);
    d.plan.push({ do: 'chosen', what: e.what, ids });
  }
}

// ---------- Announcing ----------

/** Makes the choices it needs as it's used, then pays for it. */
function announce(draft: GameState, item: CardItem) {
  const d = item.doing;
  while (d.todo.length) {
    const e = d.todo[0];
    if (!asksNow(e)) {
      d.plan.push(e);
      d.todo.shift();
      if (turnsOn(e)) d.plan.push(...d.todo.splice(0));
      continue;
    }
    if (e.do === 'if') {
      if (!known(e.if)) {
        d.plan.push(...d.todo.splice(0));
        continue;
      }
      const v = viewOf(draft, item, d.it.length ? draft.cards[d.it[0]] : undefined);
      d.todo.splice(0, 1, ...(e.if.every((c) => holds(v, c)) ? e.then : (e.else ?? [])));
    } else if (e.do === 'modes') {
      if (!modes(draft, item, e)) return;
    } else if (e.do === 'choose') {
      if (choose(draft, item, e) !== 'settled') return;
    }
  }
  settleCost(draft, item);
}

/** Choosing a mode. True once it's settled. */
function modes(draft: GameState, item: CardItem, e: Extract<Effect, { do: 'modes' }>): boolean {
  const { doing: d } = item;
  const n = valueOf(viewOf(draft, item), e.n);
  const all = !!e.all && holds(viewOf(draft, item), e.all);
  if (all && e.allMust) {
    d.todo.splice(0, 1, ...e.modes.flatMap((m) => m.does));
    return true;
  }
  if (n <= 0) {
    d.todo.shift();
    return true;
  }
  const by = chooserFor(item, e.by);
  const self = draft.cards[item.cardId];
  let options = e.modes.map((m, i) => ({ label: spoken(m.text), value: i + 1, ...(missing(draft, item, m.does) ? { off: missing(draft, item, m.does)! } : {}) }));
  if (e.fresh) {
    // Only the ones not chosen before; one that can't be done, only if nothing else is left.
    const used = self?.used ?? [];
    options = options.filter((o) => !used.includes(o.value - 1)).map(({ off: _, ...o }) => o);
    const hard = options.map((o) => cannot(draft, item, e.modes[o.value - 1].does));
    if (hard.some((h) => !h)) options = options.map((o, i) => (hard[i] ? { ...o, off: 'It can’t be done' } : o));
    if (!options.length) {
      d.todo.shift();
      return true;
    }
  }
  const open = options.filter((o) => !o.off);
  if (!open.length) {
    if (d.phase === 'announce' && d.kind === 'triggered') drop(draft, item.id);
    else d.todo.shift();
    return false;
  }
  if (open.length === 1 && !all && n === 1 && (d.kind === 'triggered' || d.phase === 'resolve')) {
    if (e.fresh) chooseFresh(draft, item, e, open[0].value - 1, by);
    d.todo.splice(0, 1, ...e.modes[open[0].value - 1].does);
    return true;
  }
  if (all && open.length === options.length) options.push({ label: 'Both', value: 99 });
  ask(item, { kind: 'buttons', prompt: n > 1 ? `Choose one (${n} to go)` : 'Choose one', options }, by);
  return false;
}

/** An option chosen "that hasn't been chosen yet": the card remembers it. */
function chooseFresh(draft: GameState, item: CardItem, e: Extract<Effect, { do: 'modes' }>, i: number, by: PlayerId) {
  const self = draft.cards[item.cardId];
  if (self) (self.used ??= []).push(i);
  pushLog(draft, by, `${playerName(draft, by)} chooses: ${spoken(e.modes[i].text)}`);
}

/** The rest of its cost: what to sacrifice or banish, an optional extra — then it's paid, and it's on the stack. */
function settleCost(draft: GameState, item: CardItem) {
  const { doing: d, player } = item;
  const c = d.cost;
  if (c) {
    if (typeof c.sacrifice === 'object' && !d.payWith) {
      ask(item, { kind: 'cards', cost: 'sacrifice', prompt: 'Choose what to sacrifice' });
      const pick = pickOf(draft, item)!;
      const legal = pick.legal(ctxOf(draft, item));
      if (!legal.length) return cancel(draft, item, 'there is nothing to sacrifice');
      return;
    }
    if (c.reassemble && !d.payWith) {
      ask(item, { kind: 'cards', cost: 'reassemble', prompt: '' });
      return;
    }
    const base = d.free ? (d.tally.protection ?? 0) : c.resonance;
    const own = !!c.exhaust && draft.cards[item.cardId]?.zone === 'leylineRow' ? 1 : 0;
    if (c.optional && d.paidMore === undefined) {
      if (canPayResonance(draft, player, base + own + c.optional)) {
        ask(item, { kind: 'buttons', prompt: `Pay ${c.optional} more Resonance?`, options: [{ label: `Pay ${c.optional} more`, value: 1 }, { label: 'Don’t', value: 0 }] });
        return;
      }
      d.paidMore = false;
    }
    const resonance = base + (d.paidMore ? (c.optional ?? 0) : 0);
    if (!canPayResonance(draft, player, resonance + own)) return cancel(draft, item, `it needs ${resonance} Resonance`);
    if (c.focus > draft.players[player].focus) return cancel(draft, item, `it needs ${c.focus} Focus`);
    pay(draft, item, resonance);
  }
  onStack(draft, item);
}

/** It can't be paid for after all: back as it was. */
function cancel(draft: GameState, item: CardItem, why?: string) {
  const { doing: d, player } = item;
  drop(draft, item.id);
  const card = draft.cards[item.cardId];
  if (d.kind === 'spell' && card?.zone === 'chants' && !d.copy) {
    card.zone = d.from ?? 'hand';
    card.owner = player;
    if (d.fromIndex !== undefined) card.zoneIndex = d.fromIndex;
  }
  // Never used after all: it can still be, once this turn.
  if (d.key) {
    const use = tallyOf(draft, player);
    use.once = use.once?.filter((k) => k !== d.key);
  }
  if (why) pushLog(draft, player, `${d.source?.name} can’t be used: ${why}`);
}

function pay(draft: GameState, item: CardItem, resonance: number) {
  const { doing: d, player } = item;
  const c = d.cost!;
  const source = draft.cards[item.cardId];
  const paid: NonNullable<Pending['paid']> = {};
  const use = tallyOf(draft, player);
  if (c.exhaust && source) {
    source.exhausted = true;
    paid.tapped = [source.id];
  }
  if (c.counter && source) {
    const name = Object.keys(source.counters).find((k) => k.toLowerCase() === c.counter!.toLowerCase());
    if (name) {
      new Fx(draft, item).uncounter(source, name, 1);
      paid.counters = [{ cardId: source.id, name, n: 1 }];
    }
  }
  if (resonance) {
    const p = payResonance(draft, player, resonance);
    paid.tapped = [...(paid.tapped ?? []), ...p.tapped];
    paid.channeled = p.channeled;
  }
  if (c.focus) {
    draft.players[player].focus -= c.focus;
    use.focus = (use.focus ?? 0) + c.focus;
    paid.focus = c.focus;
  }
  const gone = c.sacrifice === 'this' ? [item.cardId] : (d.payWith ?? []);
  if (c.reassemble) {
    gone.forEach((id) => draft.cards[id] && banish(draft, draft.cards[id]));
    paid.final = true;
  } else if (gone.length) {
    d.tally.sacrificedAttack = gone.reduce((n, id) => n + (draft.cards[id] ? (statsOf(draft, draft.cards[id])?.attack ?? 0) : 0), 0);
    gone.forEach((id) => draft.cards[id] && die(draft, draft.cards[id], 'is sacrificed'));
    paid.final = true;
  }
  if (c.banishThis && source) {
    banish(draft, source);
    paid.final = true;
  }
  item.paid = paid;
}

/** Its choices are made and its cost is paid. */
function onStack(draft: GameState, item: CardItem) {
  const { doing: d, player } = item;
  d.phase = 'waiting';
  rename(item);
  delete d.ask;
  item.stage = 'answer';
  item.who = other(player);
  if (d.chose.length) emit(draft, { e: 'chose', player, item: item.id, cards: [...new Set(d.chose)] });
  if (d.copy) {
    pushLog(draft, player, `The copy of ${d.source?.name} goes on the stack${d.chose.length ? `, choosing ${[...new Set(d.chose)].map((id) => draft.cards[id]?.name).join(' and ')}` : ''}`);
    return;
  }
  if (d.kind === 'triggered') return;
  tidyCast(draft, item);
  const names = [...new Set(d.chose)].map((id) => draft.cards[id]).filter((c) => c && c.zone !== 'hand' && c.zone !== 'deck').map((c) => (c.zone === 'nexusLord' ? playerName(draft, c.owner) : c.name));
  const price = [d.cost?.focus ? `${d.cost.focus} Focus` : '', !d.free && d.cost?.resonance ? `${d.cost.resonance + (d.paidMore ? (d.cost.optional ?? 0) : 0)} Resonance` : ''].filter(Boolean).join(', ');
  const verb = d.kind === 'spell' ? `casts ${d.source?.name}${d.free ? ' without paying for it' : ''}` : `uses ${d.source?.name}`;
  pushLog(draft, player, `${playerName(draft, player)} ${verb}${d.response ? ' in response' : ''}${price ? ` (${price})` : ''}${names.length ? `, choosing ${names.join(' and ')}` : ''}`);
}

// ---------- Resolving ----------

/** No one has anything to say to it: it starts to happen. */
export function beginResolving(item: CardItem) {
  const d = item.doing;
  d.phase = 'resolve';
  d.todo = d.plan;
  d.plan = [];
  if (d.about) d.it = d.about;
  item.stage = 'choose';
  item.who = item.player;
  delete d.ask;
  delete item.responding;
}

export const isRunning = (item: CardItem): boolean => item.stage === 'choose' && !item.doing.ask;

/** Moves it along: to its next question, onto the stack, through its next effect, or away. */
export function advanceItem(draft: GameState, id: string) {
  const item = draft.pending?.find((p) => p.id === id);
  if (!isCardItem(item)) return;
  const d = item.doing;
  if (d.phase === 'announce') return d.byHand && d.kind === 'triggered' ? onStack(draft, item) : announce(draft, item);
  if (d.byHand && d.did === undefined) {
    ask(item, { kind: 'buttons', prompt: 'Do what it says, then carry on', options: [{ label: 'Done', value: 1 }] });
    return;
  }
  if (!d.todo.length || d.byHand) return finish(draft, item);
  perform(draft, item, d.todo[0]);
}

/** It has finished resolving: a permanent comes into play, a Chant goes to the Dustrealm. */
function finish(draft: GameState, item: CardItem) {
  const { doing: d, player } = item;
  drop(draft, item.id);
  noteResolved(draft, item, [...d.chose, ...d.it, ...(d.kind === 'triggered' ? (d.about ?? []) : [])]);
  // What it revealed from a deck goes back to being hidden wherever it ended up out of sight.
  if (d.plan.some((e) => e.do === 'revealTop') || d.todo.some((e) => e.do === 'revealTop'))
    d.shown?.forEach((id) => {
      const c = draft.cards[id];
      if (c && (c.zone === 'deck' || c.zone === 'hand')) c.revealedTo = [];
    });
  const card = draft.cards[item.cardId];
  if (d.kind !== 'spell' || card?.zone !== 'chants' || d.copy) return;
  if (card.type === 'Chant') {
    if (d.after === 'banish') banish(draft, card);
    else sendToDustrealm(draft, card);
    return;
  }
  const needs = hostFor(card);
  const host = needs ? draft.cards[d.it[0]] : undefined;
  if (needs && !host) {
    pushLog(draft, player, `${card.name} has nothing to go on`);
    sendToDustrealm(draft, card);
    return;
  }
  enterField(draft, card, player, { came: { cast: true, ...(d.opener ? { opener: true } : {}), ...(d.free ? {} : { paidForIt: true }) }, host: host?.id, counter: d.counter });
  if (d.position) card.position = d.position;
}

/** Countered: it does nothing, and a card goes to the Dustrealm. */
export function counterItem(draft: GameState, item: Pending) {
  drop(draft, item.id);
  const card = draft.cards[item.cardId];
  if (item.doing?.kind === 'spell' && card?.zone === 'chants' && !item.doing.copy) sendToDustrealm(draft, card);
}

const spawnsStay = (draft: GameState, card: CardInstance) =>
  /Spawn/i.test(card.name) && Object.values(draft.cards).some((c) => c.owner === card.owner && c.zone === 'field' && /Spawn tokens you control no longer sacrifice at the end of turn/i.test(c.rulesText ?? '') && lordOf(draft, c.owner)?.isFlipped);

/** Carries out one effect, or stops to ask about it. */
function perform(draft: GameState, item: CardItem, e: Effect) {
  const { doing: d, player } = item;
  const enemy = other(player);
  const x = new Fx(draft, item);
  const card = (id: string | undefined) => (id ? draft.cards[id] : undefined);
  const first = card(d.it[0]);
  const v = viewOf(draft, item, first ?? d.seen?.[0]);
  const num = (n: Parameters<typeof valueOf>[1], on?: CardInstance) => valueOf(on ? { ...v, on } : v, n);
  const inPlay = (c: CardInstance | undefined) => !!c && (c.zone === 'field' || c.zone === 'leylineRow');
  const done = () => void d.todo.shift();
  const instead = (...more: Effect[]) => void d.todo.splice(0, 1, ...more);
  const self = card(item.cardId);
  const at = (w: Who): CardInstance[] => {
    if (typeof w === 'object') return Object.values(draft.cards).filter((c) => matches(v, c, w.every));
    const ids = w === 'it' ? d.it : w === 'made' ? d.made : w === 'this' ? [item.cardId] : w === 'host' ? [self?.attachedTo ?? d.host ?? ''] : [];
    if (w === 'you' || w === 'enemy') return [lordOf(draft, w === 'you' ? player : enemy)].filter((c): c is CardInstance => !!c);
    return ids.map(card).filter((c): c is CardInstance => !!c);
  };
  /** Does it to each, remembers them as "it", and whether anything came of it. */
  const each = (w: Who, act: (c: CardInstance) => boolean | void) => {
    const them = [...new Set(at(w))];
    const hit = them.filter((c) => act(c) !== false);
    d.did = hit.length > 0;
    if (typeof w === 'object') d.it = them.map((c) => c.id);
    return hit.length;
  };
  const controllerOfIt = (): PlayerId => (d.seen?.[0] ?? first)?.owner ?? enemy;

  switch (e.do) {
    case 'choose': {
      choose(draft, item, e);
      return;
    }
    case 'chosen': {
      // Checked again now that it matters: what can no longer be chosen is left alone.
      const still = new Set(legalFor(draft, item, { do: 'choose', what: e.what, n: 1 }).map((c) => c.id));
      d.it = e.ids.filter((id) => still.has(id));
      d.seen = d.it.map((id) => snap(draft.cards[id]));
      return done();
    }
    case 'modes':
      if (!modes(draft, item, e) && !d.ask) return;
      return;
    case 'if':
      return instead(...(e.if.every((c) => holds(v, c)) ? e.then : (e.else ?? [])));
    case 'times':
      return instead(...Array.from({ length: num(e.n) }, () => e.does).flat());
    case 'may': {
      const short = e.focus && draft.players[player].focus < e.focus ? 'Not enough Focus' : e.resonance && !canPayResonance(draft, player, e.resonance) ? 'Not enough Resonance' : missing(draft, item, e.does);
      if (short) {
        d.did = false;
        return instead(...(e.otherwise ?? []));
      }
      ask(item, { kind: 'buttons', prompt: `${spoken(e.text)}?`, may: true, options: [{ label: spoken(e.text), value: 1 }, { label: 'Don’t', value: 0 }] });
      return;
    }

    // Dice
    case 'roll': {
      const n = num(e.dice);
      d.rolls = [];
      const use = tallyOf(draft, player);
      for (let i = 0; i < n; i += 1) {
        const { result, nextSeed } = rollDie(6, draft.rngState);
        draft.rngState = nextSeed;
        use.rolled = (use.rolled ?? 0) + 1;
        d.rolls.push(result);
        pushLog(draft, player, `${playerName(draft, player)} rolls a ${result} (d6)`);
      }
      d.tally.dice = n;
      return instead({ do: 'rolled', of: e });
    }
    case 'rolled':
      return rolled(draft, item, e.of);
    case 'useResult':
      // One die's two results, rolled and rerolled: which it keeps.
      ask(item, { kind: 'buttons', prompt: 'Use which result?', options: [e.was ?? 0, e.now ?? 0].map((r) => ({ label: String(r), value: r })) });
      return;
    case 'byRoll': {
      const face = e.table.find((f) => (d.roll ?? 0) >= f.from && (d.roll ?? 0) <= f.to) ?? ((d.roll ?? 0) > 6 ? e.table.at(-1) : e.table[0]);
      return instead(...(face?.does ?? []));
    }

    // Players
    case 'draw': {
      const n = num(e.n);
      x.draw(n, e.who === 'controller' ? controllerOfIt() : player);
      d.tally.drawn = (d.tally.drawn ?? 0) + n;
      return done();
    }
    case 'discard': {
      const who = e.who === 'enemy' ? enemy : player;
      const n = Math.min(num(e.n), cardsInZone(draft, who, 'hand').length);
      d.did = n > 0;
      if (!n) return done();
      if (e.random) {
        const chosen = d.it.filter((id) => card(id)?.zone === 'hand' && card(id)?.owner === who);
        const { result, nextSeed } = seededShuffle(chosen.length ? chosen : cardsInZone(draft, who, 'hand').map((c) => c.id), draft.rngState);
        draft.rngState = nextSeed;
        d.it = result.slice(0, n);
        return instead({ do: 'discardIt' });
      }
      return instead({ do: 'choose', what: { kinds: ['card'], zone: 'hand', side: 'yours' }, n, late: true, ...(e.who === 'enemy' ? { by: 'enemy' as const } : {}) }, { do: 'discardIt' });
    }
    case 'discardIt':
      for (const c of at('it')) {
        if (c.zone !== 'hand') continue;
        pushLog(draft, c.owner, `${playerName(draft, c.owner)} discards ${c.name}`);
        sendToDustrealm(draft, c);
      }
      return done();
    case 'mill': {
      const top = cardsInZone(draft, player, 'deck').slice(0, num(e.n));
      [...top].forEach((c) => sendToDustrealm(draft, draft.cards[c.id]));
      d.did = top.some(isCreature);
      pushLog(draft, player, `${playerName(draft, player)} mills ${top.length}${top.length ? `: ${top.map((c) => c.name).join(', ')}` : ''}`);
      return done();
    }
    case 'learn':
      done();
      new Fx(draft, { ...item, ability: 'learn' }).learn(num(e.n));
      return;
    case 'focus':
      if (d.kind === 'triggered' && noTriggeredFocus(draft)) pushLog(draft, player, 'Triggered abilities can’t give Focus');
      else x.focus(num(e.n));
      return done();
    case 'loseFocus': {
      const p = draft.players[enemy];
      const n = num(e.n);
      if (p.focus === 0 && e.orLife) x.loseLife(enemy, e.orLife);
      else {
        const lost = Math.min(n, p.focus);
        p.focus -= lost;
        pushLog(draft, enemy, `${p.name} loses ${lost} Focus (${p.focus})`);
      }
      return done();
    }
    case 'siphon':
      x.siphon(num(e.n));
      return done();
    case 'life':
      gainLife(draft, player, num(e.n));
      return done();
    case 'loseLife': {
      const n = num(e.n);
      const host = card(d.host);
      if (n > 0) x.loseLife(e.who === 'you' ? player : e.who === 'enemy' ? enemy : ((host ?? d.seen?.[0])?.owner ?? enemy), n);
      return done();
    }
    case 'channel': {
      const use = tallyOf(draft, player);
      use.channeled = (use.channeled ?? 0) + num(e.n);
      pushLog(draft, player, `${playerName(draft, player)} Channels ${num(e.n)} Resonance with ${d.source?.name ?? 'a Leyline'}`);
      return done();
    }
    case 'stat': {
      const use = tallyOf(draft, player);
      use[e.stat] = (use[e.stat] ?? 0) + e.n;
      pushLog(draft, player, `${playerName(draft, player)} has ${e.n} more ${e.stat === 'intelligence' ? 'Intelligence' : 'Leadership'} this turn`);
      return done();
    }
    case 'swapStats': {
      const use = tallyOf(draft, player);
      use.swapped = !use.swapped;
      pushLog(draft, player, `${playerName(draft, player)} exchanges their Intelligence and Leadership this turn`);
      return done();
    }
    case 'noEdicts':
      tallyOf(draft, player).noEdicts = true;
      return done();
    case 'noFocus': {
      const who = e.who === 'controller' ? controllerOfIt() : enemy;
      tallyOf(draft, who).noFocus = true;
      pushLog(draft, player, `${playerName(draft, who)} can't gain Focus this turn`);
      return done();
    }
    case 'veilYou':
      tallyOf(draft, player).veiled = true;
      pushLog(draft, player, `${playerName(draft, player)} has Veil this turn`);
      return done();
    case 'nextChantQuick':
      tallyOf(draft, player).nextChantQuick = true;
      return done();
    case 'extraAction':
      tallyOf(draft, player).extraActions = 2;
      return done();
    case 'ascend':
      ascendNowFor(draft, player, item.id);
      return done();

    // Damage
    case 'damage': {
      // "…would inflict non-combat damage, you may have it inflict damage equal to … instead"
      const swap = d.tally.swap === undefined ? damageSwapFor(draft, player) : null;
      if (swap && !swap.r.combat) {
        const was = e.divided ? 0 : num(e.n);
        const now = swapAmount(draft, swap);
        spendSwap(draft, player, swap.key);
        if (swap.r.may && now !== was) {
          d.tally.swapTo = now;
          ask(item, { kind: 'buttons', prompt: `${swap.card.name}: inflict ${now} damage instead${was ? ` of ${was}` : ''}?`, options: [{ label: `Inflict ${now}`, value: 1 }, { label: was ? `Keep ${was}` : 'Keep it', value: 0 }] });
          return;
        }
        d.tally.swap = swap.r.may ? 0 : 1;
        if (!swap.r.may) d.tally.swapTo = now;
      }
      const swapped = d.tally.swap === 1 ? d.tally.swapTo : undefined;
      delete d.tally.swap;
      delete d.tally.swapTo;
      const hits: Hit[] = [];
      const source = self?.zone === 'field' || self?.zone === 'chants' ? self : (d.source ?? self);
      const add = (c: CardInstance, n: number) => hits.push({ source, by: player, to: c.id, n: swapped ?? n, decided: true });
      if (e.divided) {
        const shares = new Map<string, number>();
        d.it.forEach((id) => shares.set(id, (shares.get(id) ?? 0) + 1));
        shares.forEach((n, id) => card(id) && add(draft.cards[id], n));
      } else {
        const them = [...at(e.to), ...(e.also ? at(e.also) : [])];
        them.forEach((c) => add(c, num(e.n, c)));
        if (typeof e.to === 'object') d.it = them.filter((c) => c.zone === 'field').map((c) => c.id);
      }
      d.did = hurt(draft, hits).size > 0;
      return done();
    }
    case 'damageYou': {
      const me = lordOf(draft, player);
      if (me) hurt(draft, [{ source: self ?? d.source, by: player, to: me.id, n: num(e.n) }]);
      return done();
    }

    // Counters
    case 'counter': {
      if (e.divided) {
        const shares = new Map<string, number>();
        d.it.forEach((id) => shares.set(id, (shares.get(id) ?? 0) + 1));
        shares.forEach((n, id) => inPlay(card(id)) && x.counter(card(id), e.name, n));
      } else {
        each(e.on, (c) => {
          const n = num(e.n, c);
          if ((!inPlay(c) && c.zone !== 'nexusLord') || n <= 0) return false;
          x.counter(c, e.name, n);
        });
      }
      return done();
    }
    case 'uncounter':
      each(e.from, (c) => x.uncounter(c, e.name, num(e.n)) > 0);
      return done();
    case 'moveCounter':
      return instead(
        { do: 'choose', what: { kinds: ['creature'], counter: e.name }, n: 1, late: true },
        { do: 'moveFrom', name: e.name },
        { do: 'choose', what: { kinds: ['creature'], except: 'it' }, n: 1, late: true },
        { do: 'moveTo', name: e.name },
      );
    case 'moveFrom':
      d.tally.moved = first && countersOn(first, e.name) ? x.uncounter(first, e.name, 1) : 0;
      return done();
    case 'moveTo':
      if (first && d.tally.moved) {
        x.moved(first, e.name);
        pushLog(draft, player, `A ${e.name === '-1/-1 Mutate' ? 'Mutate' : e.name} counter moves onto ${first.name}`);
      }
      return done();

    // Tokens
    case 'conjure': {
      const made = conjure(draft, player, e.token, num(e.n), { ...(e.size !== undefined ? { size: num(e.size) } : {}), keywords: e.with, gives: e.gives });
      // Conjured one after another in a sentence: "those creatures" are all of them.
      d.made = [...(d.tally.conjuring ? d.made : []), ...made.map((c) => c.id)];
      d.tally.conjuring = 1;
      if (e.blocking) {
        const fight = draft.combat?.attacks.find((a) => a.cardId === d.it[0]);
        if (fight) fight.blockers.push(...made.map((c) => c.id));
      }
      if (d.todo[1]?.do !== 'conjure') delete d.tally.conjuring;
      return done();
    }
    case 'copyToken': {
      const of = d.seen?.[0] ?? first;
      d.made = of ? [copyOf(draft, player, of, e).id] : [];
      return done();
    }
    case 'readyMade':
      at('made').forEach((c) => {
        c.exhausted = false;
        if (e.rush) (c.keywords ??= []).push('Rush');
      });
      return done();
    case 'become':
      each('it', (c) => {
        if (!inPlay(c)) return false;
        (c.types ??= []).push(...e.types);
        c.became = { size: e.size, ...(e.affinity ? { affinity: e.affinity } : {}) };
      });
      return done();

    // Permanents
    case 'destroy':
      each(e.what, (c) => inPlay(c) && destroy(draft, c));
      return done();
    case 'sacrifice': {
      const n = each(e.what, (c) => {
        if (!inPlay(c)) return false;
        d.tally.sacrificedAttack = statsOf(draft, c)?.attack ?? 0;
        return die(draft, c, 'is sacrificed');
      });
      d.tally.sacrificed = n;
      return done();
    }
    case 'exhaust':
      each(e.what, (c) => {
        if (!inPlay(c) || c.exhausted) return false;
        c.exhausted = true;
        pushLog(draft, player, `${c.name} is exhausted`);
      });
      return done();
    case 'ready':
      each(e.what, (c) => (inPlay(c) ? x.ready(c) : false));
      return done();
    case 'banish': {
      let n = 0;
      each(e.what, (c) => {
        if (c.zone !== 'field' && c.zone !== 'leylineRow' && c.zone !== 'dustrealm') return false;
        const until = e.until === 'thisLeaves' ? (inPlay(self) ? self!.id : null) : e.until === 'endOfTurnIfYours' && c.owner === player ? 'turn' : undefined;
        // Held only while this is in play, and it has already gone: nothing happens.
        if (until === null) return false;
        if (isCreature(c) && c.owner !== player) n += 1;
        pushLog(draft, player, `${c.name} is banished`);
        banish(draft, c, until);
      });
      d.tally.banished = n;
      return done();
    }
    case 'control':
      each(e.what, (c) => {
        const was = c.owner;
        takeControl(draft, c, player);
        if (!e.while || c.owner === was || !self || !inPlay(self)) return;
        const link = addLink(draft, { source: self.id, card: c.id, player, while: 'sourceExhausted', end: 'returnControl', text: `is yours while ${self.name} stays exhausted` });
        (c.temp ??= []).push({ link, note: `Yours while ${self.name} stays exhausted` });
      });
      return done();
    case 'sacrificeLater':
      each(e.what, (c) => {
        if (!inPlay(c) || spawnsStay(draft, c)) return false;
        (c.temp ??= []).push({ doomed: true, note: 'Sacrificed at end of turn' });
      });
      return done();
    case 'toHand':
      each(e.what, (c) => {
        pushLog(draft, player, `${c.name} goes to ${playerName(draft, c.home ?? c.owner)}'s hand`);
        toHand(draft, c, e.locked);
      });
      return done();
    case 'toField': {
      each(e.what, (c) => {
        if (inPlay(c)) return false;
        const host = e.attached ? d.it[0] : undefined;
        if (e.attached && !inPlay(card(host))) return false;
        enterField(draft, c, player, { exhausted: e.exhausted, host });
        if (e.counters && num(e.counters[1]) > 0) x.counter(c, e.counters[0], num(e.counters[1]));
        pushLog(draft, player, `${c.name} enters the field`);
      });
      return done();
    }
    case 'pump':
      each(e.who, (c) => {
        if (!inPlay(c)) return false;
        const power = (e.sign?.[0] ?? 1) * num(e.attack, c);
        const toughness = (e.sign?.[1] ?? 1) * num(e.defense, c);
        // Only keywords, and it has them all for this turn already: nothing new to say.
        if (!power && !toughness && !e.gives?.length && e.until !== 'nextTurn' && e.keywords?.length && e.keywords.every((k) => c.temp?.some((t) => t.keywords?.includes(k)))) return;
        (c.temp ??= []).push({
          ...(power ? { power } : {}),
          ...(toughness ? { toughness } : {}),
          ...(e.keywords?.length ? { keywords: e.keywords } : {}),
          ...(e.gives?.length ? { gives: e.gives } : {}),
          ...(e.until === 'nextTurn' ? { nextTurn: true } : {}),
        });
        const sign = (n: number) => `${n < 0 ? '-' : '+'}${Math.abs(n)}`;
        const gets = [power || toughness ? `${sign(power)}/${sign(toughness)}` : '', ...(e.keywords ?? []), ...(e.gives ?? []).map((g) => `“${spoken(g)}”`)].filter(Boolean).join(', ');
        if (gets) pushLog(draft, player, `${c.name} gets ${gets} until ${e.until === 'nextTurn' ? 'the next turn' : 'end of turn'}`);
      });
      return done();
    case 'silence':
      each(e.who, (c) => {
        if (!inPlay(c)) return false;
        (c.temp ??= []).push({ silenced: true, ...(e.while ? { whileCounter: e.while } : {}), note: 'No abilities' });
      });
      return done();
    case 'cant':
      each(e.who, (c) => {
        if (!inPlay(c)) return false;
        (c.temp ??= []).push(e.what === 'block' ? { cantBlock: true, note: 'Can’t block' } : e.what === 'attack' ? { cantAttack: true, note: 'Can’t attack' } : { staysExhausted: true, nextTurn: true, note: 'Won’t ready next turn' });
      });
      return done();

    // Armaments, and things named
    case 'attach': {
      const host = d.it.length ? first : lordOf(draft, player);
      if (self && inPlay(self) && host) wear(draft, self!, host, player);
      done();
      if (self && needsAffinity(self)) d.todo.unshift({ do: 'name', what: 'affinity' });
      return;
    }
    case 'armIt': {
      const arm = first;
      if (!arm) return done();
      return instead({ do: 'choose', what: { kinds: ['creature', 'you'], side: 'yours' }, n: 1, late: true }, { do: 'attachTo', card: arm.id });
    }
    case 'attachTo': {
      const arm = card(e.card);
      if (arm && inPlay(arm) && first) wear(draft, arm, first, player);
      return done();
    }
    case 'name': {
      if (e.value) {
        if (self) self.chosen = e.value;
        return done();
      }
      const list = e.what === 'affinity' ? ['Divinity', 'Corruption', 'Arcane', 'Primal', 'Chaos'] : typesAmong(draft, player);
      ask(item, { kind: 'buttons', prompt: e.what === 'affinity' ? 'Choose an affinity' : 'Choose a creature type', options: list.map((label, i) => ({ label, value: i + 1 })) });
      return;
    }

    // The stack
    case 'counterSpell': {
      const on = draft.pending?.find((p) => p.id !== item.id && p.stage === 'answer' && p.cardId === d.it[0] && p.doing?.kind !== 'window');
      if (!on) return done();
      if (e.unless && canPayResonance(draft, on.player, e.unless) && d.tally.asked === undefined) {
        ask(item, { kind: 'buttons', prompt: `Pay ${e.unless} Resonance, or ${draft.cards[on.cardId]?.name} is countered`, options: [{ label: `Pay ${e.unless}`, value: 1 }, { label: 'Let it be countered', value: 0 }] }, on.player);
        return;
      }
      pushLog(draft, player, `${draft.cards[on.cardId]?.name} is countered`);
      d.seen = [snap(draft.cards[on.cardId])];
      d.seen[0].owner = on.player;
      counterItem(draft, on);
      return done();
    }
    case 'castFree':
      done();
      if (first) castFree(draft, item, first, e.then);
      if (first?.zone === 'deck') {
        pushLog(draft, player, `${first.name} goes to ${playerName(draft, player)}'s hand`);
        toHand(draft, first);
      }
      return;
    case 'search':
      return instead({ do: 'choose', what: { ...e.what, zone: 'deck', side: 'yours' }, n: 1, upTo: true, late: true }, { do: 'found', to: e.to });
    case 'copy':
    case 'copied':
    case 'redirect':
    case 'redirected':
    case 'pickKeyword':
    case 'borrow':
    case 'tie':
    case 'piles':
    case 'onlyPileBlocks':
    case 'revealHand':
    case 'mark':
    case 'curse':
    case 'resetModes':
    case 'revealTop':
      return performSpecial(draft, item, e);
    case 'found': {
      if (first) {
        pushLog(draft, player, `${playerName(draft, player)} finds ${first.name}`);
        if (e.to === 'hand') toHand(draft, first);
        else enterField(draft, first, player, { exhausted: true });
      } else pushLog(draft, player, `${playerName(draft, player)} finds nothing`);
      const { result, nextSeed } = seededShuffle(cardsInZone(draft, player, 'deck').map((c) => c.id), draft.rngState);
      draft.rngState = nextSeed;
      result.forEach((id, i) => (draft.cards[id].zoneIndex = i));
      return done();
    }
  }
}

/** Puts an Armament on a creature, or on its controller's Lord. */
function wear(draft: GameState, arm: CardInstance, host: CardInstance, player: PlayerId) {
  arm.attachedTo = host.id;
  pushLog(draft, player, `${playerName(draft, player)} arms ${host.name} with ${arm.name}`);
}

const needsAffinity = (card: CardInstance) => !card.chosen && /affinity of your choice/i.test(card.rulesText ?? '');

/** The creature types among a player's cards, most common first. */
function typesAmong(state: GameState, player: PlayerId): string[] {
  const n = new Map<string, number>();
  for (const c of Object.values(state.cards)) {
    if ((c.home ?? c.owner) !== player || !isCreature(c)) continue;
    for (const t of creatureTypesOf(c)) n.set(t, (n.get(t) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, 14).map(([t]) => t);
}

// ---------- Dice ----------

/** Cards that let this player change a die they roll, not yet used this turn. */
function diceHelp(state: GameState, player: PlayerId) {
  return Object.values(state.cards).flatMap((c) => {
    if (c.owner !== player || c.zone !== 'field' || silenced(state, c)) return [];
    const s = staticsOn(state, c).find((one) => one.source.id === c.id && one.s.dice)?.s;
    return s && !state.turnUse?.[player]?.once?.includes(`${c.id}:dice`) ? [{ card: c, dice: s.dice! }] : [];
  });
}

/** The dice are down: anything that changes them, then what they come to. */
function rolled(draft: GameState, item: CardItem, e: Extract<Effect, { do: 'roll' }>) {
  const { doing: d, player } = item;
  const rolls = d.rolls ?? [];
  if (!e.final && d.tally.kept === undefined) {
    // "Other effects cannot modify or reroll this result": only its own text can.
    const options = e.locked ? [] : diceHelp(draft, player).flatMap(({ card, dice }) => rolls.flatMap((r, i) => (dice === 'six' && r === 6 ? [] : [{ label: dice === 'six' ? `Make the ${r} a 6 (${card.name})` : `Reroll the ${r} (${card.name})`, value: 0, card: card.id, die: i, dice }])));
    const own = ownRerolls(draft, item, e);
    if (options.length || own.length) {
      ask(item, { kind: 'buttons', prompt: `You rolled ${rolls.join(' and ')}`, options: [...options.map((o, i) => ({ label: o.label, value: i + 1 })), ...own, { label: rolls.length > 1 ? 'Keep them' : 'Keep it', value: 0 }] });
      return;
    }
  }
  delete d.tally.kept;
  const plus = e.plus && holds(viewOf(draft, item), e.plus.if) ? e.plus.n : 0;
  const finals = rolls.map((r) => r + plus);
  const use = tallyOf(draft, player);
  (use.finals ??= []).push(...finals);
  use.lastRoll = finals.at(-1);
  if (e.pick && finals.length > 1 && finals.some((r) => r !== finals[0])) {
    ask(item, { kind: 'buttons', prompt: 'Choose a result', options: finals.map((r) => ({ label: String(r), value: r })) });
    d.todo[0] = { do: 'rolled', of: { ...e, pick: true, final: true } };
    d.tally.picking = 1;
    return;
  }
  settleRoll(draft, item, e, e.pick ? [finals[0]] : finals);
}

/** The roll's own rerolls, if its text has them and they apply: any of the dice once each, or all of them once and a choice of results. */
function ownRerolls(draft: GameState, item: CardItem, e: Extract<Effect, { do: 'roll' }>): { label: string; value: number }[] {
  const { doing: d } = item;
  const r = e.reroll;
  if (!r || (r.if && !holds(viewOf(draft, item), r.if))) return [];
  const rolls = d.rolls ?? [];
  if (r.kind === 'any') return rolls.flatMap((x, i) => (d.rerolled?.includes(i) ? [] : [{ label: `Reroll the ${x}`, value: 100 + i }]));
  return d.rerolled?.length ? [] : [{ label: rolls.length > 1 ? 'Reroll the dice and choose' : 'Reroll it and choose a result', value: 200 }];
}

function settleRoll(_: GameState, item: CardItem, e: Extract<Effect, { do: 'roll' }>, results: number[]) {
  const { doing: d } = item;
  d.roll = results.at(-1);
  d.todo.splice(0, 1, ...results.flatMap((r) => e.table?.find((f) => r >= f.from && r <= f.to)?.does ?? (r > 6 ? (e.table?.find((f) => f.to >= 6)?.does ?? []) : [])));
}

// ---------- Answers ----------

/** What a player decided. False if it isn't allowed. */
export function answerItem(draft: GameState, item: CardItem, picks: string[][] | undefined, option: number | undefined): boolean {
  const { doing: d, player } = item;
  const a = d.ask;
  if (!a) return false;
  const go = () => {
    delete d.ask;
    item.who = player;
    return true;
  };
  if (a.kind === 'cards' || a.kind === 'divide') {
    const pick = pickOf(draft, item);
    if (!pick) return false;
    // Turned down.
    const chosen = picks ?? (pick.min === 0 ? [[]] : undefined);
    if (!chosen) return false;
    const spare = spareOf(item);
    const extra = checkPicks(ctxOf(draft, item), [pick], chosen, spare);
    if (extra === null) return false;
    const ids = chosen[0] ?? [];
    if (a.cost) {
      d.payWith = ids;
      return go();
    }
    if (a.division) {
      if (draft.combat) (draft.combat.shares ??= {})[a.division.cardId] = ids.reduce<Record<string, number>>((n, id) => ({ ...n, [id]: (n[id] ?? 0) + 1 }), {});
      return go();
    }
    if (a.among) {
      d.payWith = ids;
      d.did = true;
      return go();
    }
    const e = d.todo[0];
    if (e?.do !== 'choose') return false;
    addCost(draft, item, extra);
    take(draft, item, e, ids);
    return go();
  }
  const pressed = a.options?.find((o) => o.value === (option ?? 0));
  if (!pressed || pressed.off) return false;
  const { value } = pressed;
  if (d.byHand) {
    d.did = true;
    return go();
  }
  const e = d.todo[0];
  // Announcing: an optional extra cost.
  if (!e || (d.phase === 'announce' && d.cost?.optional && d.paidMore === undefined && !d.todo.length)) {
    d.paidMore = value === 1;
    return go();
  }
  switch (e.do) {
    case 'modes': {
      const n = valueOf(viewOf(draft, item), e.n);
      if (e.fresh && value !== 99) chooseFresh(draft, item, e, value - 1, item.who);
      const taken = value === 99 ? e.modes : [e.modes[value - 1]];
      const does = taken.flatMap((m) => m.does);
      const said = taken.map((m) => m.text).join('. ');
      d.text = d.chosenModes ? `${d.text}. ${said}` : said;
      d.chosenModes = true;
      d.todo.splice(0, 1, ...does, ...(n > 1 && value !== 99 ? [{ ...e, n: n - 1 } satisfies Effect] : []));
      return go();
    }
    case 'may': {
      d.did = value === 1;
      if (value === 1) {
        const x = new Fx(draft, item);
        if (e.life) x.loseLife(player, e.life);
        if (e.resonance && !x.pay(e.resonance)) return false;
        if (e.focus) {
          const use = tallyOf(draft, player);
          draft.players[player].focus -= e.focus;
          use.focus = (use.focus ?? 0) + e.focus;
        }
      }
      d.todo.splice(0, 1, ...(value === 1 ? e.does : (e.otherwise ?? [])));
      return go();
    }
    case 'name': {
      const card = draft.cards[item.cardId];
      if (card) card.chosen = pressed.label;
      pushLog(draft, player, `${playerName(draft, player)} chooses ${pressed.label}`);
      d.todo.shift();
      return go();
    }
    case 'counterSpell': {
      const payer = item.who;
      if (value === 1) {
        new Fx(draft, item).pay(e.unless ?? 0, payer);
        d.todo.shift();
      } else d.tally.asked = 1;
      return go();
    }
    case 'rolled': {
      if (d.tally.picking) {
        delete d.tally.picking;
        settleRoll(draft, item, e.of, [value]);
        return go();
      }
      if (value === 0) {
        d.tally.kept = 1;
        return go();
      }
      const rolls = d.rolls!;
      const fresh = () => {
        const { result, nextSeed } = rollDie(6, draft.rngState);
        draft.rngState = nextSeed;
        return result;
      };
      if (value >= 100 && value < 200) {
        const i = value - 100;
        const result = fresh();
        pushLog(draft, player, `${playerName(draft, player)} rerolls the ${rolls[i]}: ${playerName(draft, player)} rolls a ${result} (d6)`);
        rolls[i] = result;
        (d.rerolled ??= []).push(i);
        return go();
      }
      if (value === 200) {
        d.rerolled = rolls.map((_, i) => i);
        const choices: Effect[] = [];
        rolls.forEach((was, i) => {
          const now = fresh();
          pushLog(draft, player, `${playerName(draft, player)} rerolls the ${was}: ${playerName(draft, player)} rolls a ${now} (d6)`);
          if (now !== was) choices.push({ do: 'useResult', die: i, was, now });
        });
        d.todo.unshift(...choices);
        return go();
      }
      const options = diceHelp(draft, player).flatMap(({ card, dice }) => rolls.flatMap((r, i) => (dice === 'six' && r === 6 ? [] : [{ card, i, dice }])));
      const o = options[value - 1];
      if (!o) return false;
      (tallyOf(draft, player).once ??= []).push(`${o.card.id}:dice`);
      if (o.dice === 'six') {
        pushLog(draft, player, `${o.card.name} makes the ${rolls[o.i]} a 6`);
        rolls[o.i] = 6;
      } else {
        const { result, nextSeed } = rollDie(6, draft.rngState);
        draft.rngState = nextSeed;
        pushLog(draft, player, `${playerName(draft, player)} rerolls the ${rolls[o.i]}: ${playerName(draft, player)} rolls a ${result} (d6)`);
        // "You may use either result instead."
        if (/You may use either result instead/i.test(o.card.rulesText ?? '') && lordOf(draft, player)?.isFlipped && result !== rolls[o.i]) {
          d.tally.die = o.i;
          ask(item, { kind: 'buttons', prompt: 'Use which result?', options: [rolls[o.i], result].map((r) => ({ label: String(r), value: r })) });
          d.todo.unshift({ do: 'useResult' });
          return true;
        }
        rolls[o.i] = result;
      }
      return go();
    }
    case 'useResult':
      d.rolls![e.die ?? d.tally.die] = value;
      d.todo.shift();
      return go();
    case 'damage':
      d.tally.swap = value;
      return go();
    default:
      return answerSpecial(draft, item, e, value, pressed.label) && go();
  }
}

/** Taken back before anyone has answered it: what it cost comes back, and so does the card. */
export function takeBack(draft: GameState, item: CardItem): boolean {
  const { doing: d, player } = item;
  if (d.kind === 'triggered' || d.kind === 'window' || d.kind === 'note' || d.phase === 'resolve' || item.responding || item.paid?.final || d.free) return false;
  const { paid } = item;
  const use = tallyOf(draft, player);
  paid?.tapped?.forEach((id) => draft.cards[id] && (draft.cards[id].exhausted = false));
  if (paid?.channeled) use.channeled = (use.channeled ?? 0) + paid.channeled;
  if (paid?.focus) {
    draft.players[player].focus += paid.focus;
    use.focus = Math.max(0, (use.focus ?? 0) - paid.focus);
  }
  paid?.counters?.forEach(({ cardId, name, n }) => {
    const c = draft.cards[cardId];
    if (c) c.counters[name] = (c.counters[name] ?? 0) + n;
  });
  const waiting = d.phase === 'waiting';
  cancel(draft, item);
  if (waiting) {
    if (!d.response) {
      use.actions?.pop();
      delete draft.acted;
    }
    if (d.edict) use.edicts = Math.max(0, (use.edicts ?? 0) - 1);
    pushLog(draft, player, `${playerName(draft, player)} takes back ${d.source?.name}`);
  }
  return true;
}

// ---------- In words ----------

/** A card's shorthand, said aloud: "Learn X, where X is your Intelligence". */
export function spoken(text: string): string {
  return text
    .replace(/\bEX\b/g, 'Exhaust')
    .replace(/\bR(\d+)\b/g, '$1 Resonance')
    .replace(/\bF(\d+)\b/g, '$1 Focus')
    .replace(/\bINT\b/g, 'Intelligence')
    .replace(/\bLDR\b/g, 'Leadership')
    .replace(/ASC:\s*/g, 'Ascended: ')
    .replace(/ ([.,:])/g, '$1')
    .trim()
    .replace(/^[a-z]/, (l) => l.toUpperCase());
}
