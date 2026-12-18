import { cardsInZone, playerName, pushLog, tallyOf } from '../boardOps';
import { isCreature } from '../creatureTypes';
import { other } from '../effects';
import { copyLord, lordAlternatives } from '../pending';
import { keywordsOf } from '../stats';
import type { CardInstance, GameState, Pending, PlayerId } from '../types';
import { snap } from './events';
import { addLink } from './lasting';
import { isCardItem, legalFor, viewOf, type CardItem } from './legal';
import type { Effect } from './parts';
import { ask, seatOf } from './run';
import { matches } from './truth';

// Carrying out the exception templates (exceptions.ts reads them): copies,
// redirects, borrowed keywords, piles, marks, curses, the deck's top card.
// Like run.ts, this knows the parts and no card.

export type SpecialEffect = Extract<Effect, { do: 'copy' | 'copied' | 'redirect' | 'redirected' | 'pickKeyword' | 'borrow' | 'tie' | 'piles' | 'onlyPileBlocks' | 'revealHand' | 'mark' | 'curse' | 'resetModes' | 'revealTop' }>;

const inPlay = (c: CardInstance | undefined): c is CardInstance => !!c && (c.zone === 'field' || c.zone === 'leylineRow');
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

// ---------- Copies ----------

/** What a copy would be made of: the spell this is about, still on the stack, or its player's last Edict. */
export function copySource(state: GameState, item: CardItem): Pending | null {
  const about = item.doing.about ?? [];
  const spell = state.pending?.find((p) => isCardItem(p) && p.doing.kind === 'spell' && !p.doing.copy && about.includes(p.cardId) && p.doing.phase === 'waiting');
  if (spell) return spell;
  if (about.length) return null;
  const last = state.turnUse?.[item.player]?.lastEdict;
  return last ?? null;
}

/** The creature a spell chose, when it chose only one. */
function onlyCreature(state: GameState, from: CardItem): { id: string; what: Extract<Effect, { do: 'chosen' }>['what'] } | null {
  const picks = from.doing.plan.filter((e): e is Extract<Effect, { do: 'chosen' }> => e.do === 'chosen' && e.ids.length > 0);
  const ids = picks.flatMap((e) => e.ids).filter((id) => state.cards[id] && isCreature(state.cards[id]));
  if (ids.length !== 1) return null;
  return { id: ids[0], what: picks.find((e) => e.ids.includes(ids[0]))!.what };
}

/** Everything it chose, to be chosen again: the same descriptions, as many of each. */
const rechoose = (plan: Effect[]): Effect[] => plan.map((e) => (e.do === 'chosen' ? { do: 'choose', what: e.what, n: e.ids.length } : e));

function hasChoices(p: Pending): boolean {
  return isCardItem(p) ? p.doing.plan.some((e) => e.do === 'chosen' && e.ids.length > 0) : !!p.picks?.some((x) => x.length);
}

function nameOf(state: GameState, p: Pending): string {
  if (isCardItem(p)) return p.doing.source?.name ?? state.cards[p.cardId]?.name ?? 'it';
  return `${state.cards[p.cardId]?.name.split(',')[0] ?? 'the Lord'}'s Edict`;
}

// ---------- Redirects ----------

/** The enemy spell or ability on the stack that chose this card. */
function chooserOf(state: GameState, item: CardItem, id: string): Pending | null {
  return (
    state.pending?.find((p) => {
      if (p.id === item.id || p.player === item.player || p.stage !== 'answer') return false;
      return isCardItem(p) ? p.doing.phase === 'waiting' && p.doing.chose.includes(id) : !!p.picks?.some((x) => x.includes(id));
    }) ?? null
  );
}

/** What else it could have chosen in that card's place. */
function alternatives(state: GameState, p: Pending, id: string): CardInstance[] {
  if (!isCardItem(p)) return lordAlternatives(state, p, id);
  const entry = p.doing.plan.find((e): e is Extract<Effect, { do: 'chosen' }> => e.do === 'chosen' && e.ids.includes(id));
  if (!entry) return [];
  return legalFor(state, p, { do: 'choose', what: entry.what, n: 1 }).filter((c) => !entry.ids.includes(c.id));
}

// ---------- Carrying them out ----------

export function performSpecial(draft: GameState, item: CardItem, e: SpecialEffect) {
  const { doing: d, player } = item;
  const enemy = other(player);
  const self = draft.cards[item.cardId];
  const first = d.it[0] ? draft.cards[d.it[0]] : undefined;
  const done = () => void d.todo.shift();
  const instead = (...more: Effect[]) => void d.todo.splice(0, 1, ...more);
  const log = (text: string) => pushLog(draft, player, text);

  switch (e.do) {
    // Copies
    case 'copy': {
      const from = copySource(draft, item);
      if (!from) {
        log('There is nothing to copy');
        return done();
      }
      if (e.renew === 'all' && hasChoices(from)) {
        ask(item, { kind: 'buttons', prompt: `Copy ${nameOf(draft, from)}`, options: [{ label: 'Make new choices', value: 1 }, { label: 'Keep its choices', value: 0 }] });
        return instead({ do: 'copied', renew: 'all' });
      }
      if (e.renew === 'creature' && isCardItem(from)) {
        const one = onlyCreature(draft, from);
        const others = one ? legalFor(draft, from, { do: 'choose', what: one.what, n: 1 }).filter((c) => c.id !== one.id && isCreature(c)) : [];
        if (one && others.length) {
          ask(item, { kind: 'cards', prompt: `Choose another creature for the copy, or none to keep ${draft.cards[one.id]?.name}`, among: others.map((c) => c.id), min: 0, max: 1 });
          return instead({ do: 'copied', renew: 'creature' });
        }
      }
      return instead({ do: 'copied' });
    }
    case 'copied': {
      const from = copySource(draft, item);
      const renew = e.renew === 'all' ? d.tally.renew === 1 : false;
      delete d.tally.renew;
      if (!from) return done();
      const at = seatOf(draft, item.id) + 1;
      const id = `${item.id.split('#')[0]}.copy`;
      done();
      if (!isCardItem(from)) {
        log(`${playerName(draft, player)} copies ${nameOf(draft, from)}${renew ? ', with new choices' : ''}`);
        copyLord(draft, from, id, player, renew, at);
        return;
      }
      const c = clone(from) as CardItem;
      c.id = id;
      c.player = player;
      delete c.paid;
      delete c.responding;
      Object.assign(c.doing, { copy: true, free: true, response: true });
      delete c.doing.cost;
      delete c.doing.ask;
      let said = '';
      if (renew) {
        Object.assign(c.doing, { phase: 'announce', todo: rechoose(c.doing.plan), plan: [], chose: [], it: [] });
        c.stage = 'choose';
        c.who = player;
        said = ', with new choices';
      } else {
        c.stage = 'answer';
        c.who = other(player);
        const to = e.renew === 'creature' ? d.payWith?.[0] : undefined;
        const one = to ? onlyCreature(draft, c) : null;
        if (to && one) {
          c.doing.plan = c.doing.plan.map((x) => (x.do === 'chosen' ? { ...x, ids: x.ids.map((i) => (i === one.id ? to : i)) } : x));
          c.doing.chose = c.doing.chose.map((i) => (i === one.id ? to : i));
          said = `, choosing ${draft.cards[to]?.name}`;
        }
      }
      delete d.payWith;
      (draft.pending ??= []).splice(at, 0, c);
      log(`${playerName(draft, player)} copies ${nameOf(draft, from)}${said}`);
      return;
    }

    // Redirects
    case 'redirect': {
      const target = first;
      const from = target ? chooserOf(draft, item, target.id) : null;
      if (!target || !from) {
        log('What it chose has already happened');
        return done();
      }
      const v = viewOf(draft, item);
      const legal = alternatives(draft, from, target.id).filter((c) => !e.among || matches(v, c, e.among));
      if (!legal.length) {
        log(`${nameOf(draft, from)} could choose nothing else`);
        return done();
      }
      ask(item, { kind: 'cards', prompt: `Choose what ${nameOf(draft, from)} chooses instead of ${target.name}`, among: legal.map((c) => c.id), min: 1, max: 1 });
      return instead({ do: 'redirected', from: target.id, item: from.id });
    }
    case 'redirected': {
      const to = d.payWith?.[0];
      delete d.payWith;
      const from = draft.pending?.find((p) => p.id === e.item);
      done();
      if (!to || !from) return;
      const swap = (ids: string[]) => ids.map((x) => (x === e.from ? to : x));
      if (isCardItem(from)) {
        from.doing.plan = from.doing.plan.map((x) => (x.do === 'chosen' ? { ...x, ids: swap(x.ids) } : x));
        from.doing.chose = swap(from.doing.chose);
      } else from.picks = from.picks?.map(swap);
      log(`${d.source?.name ?? 'It'}: ${nameOf(draft, from)} now chooses ${draft.cards[to]?.name} instead of ${draft.cards[e.from]?.name}`);
      return;
    }

    // Borrowed keywords
    case 'pickKeyword': {
      const was = d.seen?.[0];
      const words = was ? [...new Set(keywordsOf(draft, { ...was, zone: 'field' }))] : [];
      if (words.length > 1) {
        ask(item, { kind: 'buttons', prompt: `Choose a keyword ${was!.name} has`, options: words.map((label, i) => ({ label, value: i + 1 })) });
        return;
      }
      if (words.length) d.word = words[0];
      else log(`${was?.name ?? 'It'} has no keyword abilities`);
      return done();
    }
    case 'borrow': {
      const held = d.seen?.[0]?.id;
      if (!d.word || !inPlay(self) || !held || draft.cards[held]?.zone !== 'banished') return done();
      const link = addLink(draft, { source: self.id, card: self.id, player, while: 'heldBanished', held, end: 'dropTemp', text: `loses ${d.word}` });
      (self.temp ??= []).push({ keywords: [d.word], link, note: `${d.word}, while ${draft.cards[held].name} is banished` });
      log(`${self.name} has ${d.word} while ${draft.cards[held].name} is banished`);
      return done();
    }

    // Lasting links
    case 'tie': {
      const ids = e.what === 'it' ? d.it : [];
      if (inPlay(self))
        for (const id of ids) {
          const c = draft.cards[id];
          if (!inPlay(c)) continue;
          const link = addLink(draft, { source: self.id, card: c.id, player, while: 'sourceExhausted', end: e.end, text: `is destroyed when ${self.name} readies` });
          (c.temp ??= []).push({ link, note: `Destroyed when ${self.name} readies` });
        }
      return done();
    }

    // Piles
    case 'piles': {
      const v = viewOf(draft, item);
      const theirs = Object.values(draft.cards).filter((c) => matches(v, c, e.what)).sort((a, b) => a.zoneIndex - b.zoneIndex);
      if (d.tally.piled === undefined) {
        if (!theirs.length) {
          d.piles = [[], []];
          return done();
        }
        d.tally.piled = 0;
        ask(item, { kind: 'cards', prompt: `Put creatures in your ${e.names[0]} pile; the rest go in the ${e.names[1]} pile`, among: theirs.map((c) => c.id), min: 0, max: theirs.length }, enemy);
        return;
      }
      const one = new Set(d.payWith ?? []);
      delete d.payWith;
      delete d.tally.piled;
      d.piles = [theirs.filter((c) => one.has(c.id)).map((c) => c.id), theirs.filter((c) => !one.has(c.id)).map((c) => c.id)];
      const say = (ids: string[]) => (ids.length ? ids.map((id) => draft.cards[id]?.name).join(', ') : 'nothing');
      pushLog(draft, enemy, `${playerName(draft, enemy)} splits their creatures. ${cap(e.names[0])}: ${say(d.piles[0])}. ${cap(e.names[1])}: ${say(d.piles[1])}`);
      return done();
    }
    case 'onlyPileBlocks': {
      if (d.roll === undefined || !d.piles) return done();
      const odd = d.roll % 2 === 1;
      const pile = d.piles[odd ? 0 : 1];
      const use = tallyOf(draft, enemy);
      use.onlyBlock = use.onlyBlock ? use.onlyBlock.filter((id) => pile.includes(id)) : [...pile];
      log(`Only the ${odd ? 'odd' : 'even'} pile can block this turn${pile.length ? `: ${pile.map((id) => draft.cards[id]?.name).join(', ')}` : ' — nothing can'}`);
      return done();
    }

    // Marks
    case 'revealHand': {
      const hand = cardsInZone(draft, enemy, 'hand');
      d.shown = hand.filter((c) => !c.revealedTo.includes(player)).map((c) => c.id);
      hand.forEach((c) => c.revealedTo.includes(player) || c.revealedTo.push(player));
      pushLog(draft, enemy, `${playerName(draft, enemy)} reveals their hand${hand.length ? `: ${hand.map((c) => c.name).join(', ')}` : ', which is empty'}`);
      return done();
    }
    case 'mark': {
      const marked = new Set<string>();
      for (const id of d.it) {
        const c = draft.cards[id];
        if (c?.zone !== 'hand') continue;
        (c.marks ??= []).push(item.cardId);
        if (!c.revealedTo.includes(player)) c.revealedTo.push(player);
        marked.add(id);
        log(`${c.name} stays revealed until it's played`);
      }
      for (const id of d.shown ?? []) {
        const c = draft.cards[id];
        if (c && !marked.has(id)) c.revealedTo = c.revealedTo.filter((p) => p !== player);
      }
      delete d.shown;
      return done();
    }

    // Curses and used-up choices
    case 'curse':
      if (inPlay(self)) {
        self.cursed = enemy;
        log(`${self.name} curses ${playerName(draft, enemy)}`);
      }
      return done();
    case 'resetModes':
      if (self) delete self.used;
      return done();

    // Deck top
    case 'revealTop': {
      const top = cardsInZone(draft, player, 'deck')[0];
      d.it = top ? [top.id] : [];
      d.seen = top ? [snap(top)] : [];
      if (top) {
        if (!top.revealedTo.includes(enemy)) top.revealedTo.push(enemy);
        // Shown while this resolves, and hidden again once it has (run.ts finish).
        (d.shown ??= []).push(top.id);
        log(`${playerName(draft, player)} reveals ${top.name} from the top of their deck`);
      } else log(`${playerName(draft, player)} has no cards left to reveal`);
      return done();
    }
  }
}

const cap = (s: string) => s.replace(/^./, (l) => l.toUpperCase());

/** The answer to a question one of these asked (buttons; cards come back as payWith). False if it isn't one. */
export function answerSpecial(_: GameState, item: CardItem, e: Effect, value: number, label: string): boolean {
  const d = item.doing;
  if (e.do === 'copied') {
    d.tally.renew = value;
    return true;
  }
  if (e.do === 'pickKeyword') {
    d.word = label;
    d.todo.shift();
    return true;
  }
  return false;
}

/** Can an option be carried out at all, by whoever has to? (For choices "that haven't been chosen yet".) */
export function cannot(state: GameState, item: CardItem, does: Effect[]): boolean {
  const e = does[0];
  if (!e) return false;
  if (e.do === 'discard') return cardsInZone(state, e.who === 'enemy' ? other(item.player) : item.player, 'hand').length === 0;
  if (e.do === 'choose') return !e.upTo && legalFor(state, item, e).length === 0;
  return false;
}

/** Whose question an item's choice of options is. */
export const chooserFor = (item: CardItem, by?: 'enemy'): PlayerId => (by === 'enemy' ? other(item.player) : item.player);

