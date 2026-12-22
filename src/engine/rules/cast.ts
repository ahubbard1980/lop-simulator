import { canPayResonance, nextSharedZoneIndex, playerName, pushLog, tallyOf, cardsInZone } from '../boardOps';
import { isCreature, isInterrupt } from '../creatureTypes';
import { givenTo, isBound, isFrozen, silenced } from '../stats';
import { isAscended } from '../keywords';
import type { Action } from '../actions';
import type { CardInstance, Doing, GameState, PlayerId } from '../types';
import { costOf, edictCost, hasAccess, interveneOf, reassembleOf, wrongLord } from './costs';
import { emit, snap } from './events';
import { hostFor, isCardItem, legalFor, missing, type CardItem } from './legal';
import type { Cost, Effect, Part } from './parts';
import { partsOf, readText } from './read';
import { advanceItem, makeItem, spoken } from './run';
import { countersOn, holds, matches, type View } from './truth';

// Using a card: casting it, or activating something printed on it. First,
// whether that's allowed right now and what it costs (castWays, abilityMenu:
// the board asks these, to light up what can be used and say why the rest
// can't); then the reducer's half, which puts it on the stack.

// ---------- When ----------

export type Timing = 'action' | 'response';

/** Is it this player's moment to take an Action, or to respond? Or why it's neither. */
export function timingOf(state: GameState, player: PlayerId): Timing | { not: string } {
  if (Object.values(state.players).some((p) => p.mulligan === 'pending')) return { not: 'The game hasn’t begun' };
  const top = state.pending?.[0];
  if (top) {
    if (top.stage === 'answer' && (top.who === player || state.mode === 'goldfish')) return 'response';
    return { not: top.stage === 'answer' ? 'Wait for the other player to answer' : 'Finish what’s resolving first' };
  }
  if (state.leylineStep || state.turnTriggers?.length) return { not: 'Wait for the Action Phase' };
  if (state.combat) return { not: 'Combat is under way' };
  if (state.concentrate || state.ending) return { not: 'The Action Phase is over' };
  if (state.mode === 'goldfish') return 'action';
  if (state.actionHolder !== player) return { not: 'Wait until you have the Action' };
  if (state.acted) return { not: 'You’ve taken your Action: declare combat, or end it' };
  return 'action';
}

/** Would this be their first Action of the turn? */
const opens = (state: GameState, player: PlayerId) => !state.turnUse?.[player]?.actions?.length;

// ---------- Casting ----------

export interface CastWay {
  /** 'hand', 'intervene' (a response), 'reassemble' or 'consecrate' (from the Dustrealm). */
  key: 'hand' | 'intervene' | 'reassemble' | 'consecrate';
  label: string;
  resonance: number;
  banishes?: number;
  why: string | null;
}

/** A stand-in for the card on the stack, to see whether what it needs to choose is there. */
function trial(player: PlayerId, card: CardInstance, kind: Doing['kind'], does: Effect[], more: Partial<Doing> = {}): CardItem {
  return makeItem('', player, card, kind, '', does, more);
}

/** What casting it has to choose first: a Sigil, what it goes on. */
function needsOf(card: CardInstance): Effect[] {
  const host = hostFor(card);
  if (host) return [{ do: 'choose', what: host, n: 1 }];
  return partsOf(card).spell?.does ?? [];
}

const spellable = (card: CardInstance) => card.type !== 'Leyline' && card.type !== 'NexusLord' && card.type !== 'Token';

/** Every way this player could cast this card from where it is, and what stops each. */
export function castWays(state: GameState, player: PlayerId, card: CardInstance): CastWay[] {
  if (!spellable(card) || card.owner !== player) return [];
  const parts = partsOf(card);
  const at = timingOf(state, player);
  const opener = at === 'action' && opens(state, player);
  const cost = costOf(state, player, card, opener);
  const ways: CastWay[] = [];
  const why = (resonance: number, timing: string | null, payWith?: string | null): string | null => {
    if (timing) return timing;
    if (card.lockedTurn === state.turn) return 'It can’t be played again this turn';
    if (!hasAccess(state, player, card)) return card.affinity && card.affinity !== 'Prismatic' ? `You need a ${card.affinity} Leyline` : 'You need a Leyline';
    if (wrongLord(state, player, card)) return 'It doesn’t share an affinity with your Nexus Lord';
    if (parts.castIf) {
      const v: View = { state, me: player, source: card };
      if (!parts.castIf.every((c) => holds(v, c))) return 'You’ve used an Edict this turn';
    }
    if (!canPayResonance(state, player, resonance)) return `Needs ${resonance} Resonance`;
    if (parts.also?.sacrifice && parts.also.sacrifice !== 'this') {
      const what = parts.also.sacrifice;
      if (!Object.values(state.cards).some((c) => matches({ state, me: player, source: card }, c, what))) return 'You have nothing to sacrifice';
    }
    if (payWith) return payWith;
    return missing(state, trial(player, card, 'spell', needsOf(card), { opener }), needsOf(card));
  };
  if (card.zone === 'hand') {
    const quick = isInterrupt(card);
    const extra = quick ? undefined : interveneOf(state, player, card);
    if (at === 'response' && !quick && extra) {
      const total = cost + extra.n;
      ways.push({ key: 'intervene', label: extra.n ? `Intervene ${extra.n}` : 'Cast in response', resonance: total, why: why(total, null) });
    } else {
      // §4.5, §6.8: an Interrupt waits for a response window, unless it says it may be your first Action.
      const first = quick && /\bOpener\b|first action to cast this/i.test(card.rulesText ?? '');
      const late =
        typeof at === 'object'
          ? at.not
          : at === 'response' && !quick
            ? 'It can’t be cast in response'
            : at === 'action' && quick && state.mode !== 'goldfish' && !(first && opens(state, player))
              ? first
                ? 'An Interrupt: cast it in response, or as your first Action'
                : 'An Interrupt: cast it in response'
              : null;
      ways.push({ key: 'hand', label: 'Cast', resonance: cost, why: why(cost, late) });
    }
  } else if (card.zone === 'dustrealm') {
    const late = typeof at === 'object' ? at.not : at === 'response' ? 'It can’t be cast in response' : null;
    const n = reassembleOf(state, player, card);
    if (n !== undefined) {
      const bodies = cardsInZone(state, player, 'dustrealm').filter((c) => isCreature(c) && c.id !== card.id).length;
      ways.push({ key: 'reassemble', label: `Reassemble ${n}`, resonance: cost, banishes: n, why: why(cost, late, bodies < n ? `Needs ${n} other creature card${n === 1 ? '' : 's'} in your Dustrealm` : null) });
    }
    const { blessed } = parts;
    if (blessed) {
      const healed = state.turnUse?.[player]?.healed ?? 0;
      ways.push({ key: 'consecrate', label: `Consecrate ${blessed.life}`, resonance: cost, why: why(cost, healed < blessed.life ? `Gain ${blessed.life} life this turn first` : late) });
    }
  }
  return ways;
}

/** The first way this card can be cast right now, or why it can't be. */
export function castProblem(state: GameState, player: PlayerId, card: CardInstance): { way: CastWay | null; why: string | null } {
  const ways = castWays(state, player, card);
  const way = ways.find((w) => !w.why) ?? null;
  return { way, why: way ? null : (ways[0]?.why ?? 'It can’t be cast from there') };
}

export function cast(draft: GameState, action: Extract<Action, { type: 'CAST' }>) {
  const card = draft.cards[action.cardId];
  if (!card || draft.scripted) return;
  const player = card.owner;
  if (draft.mode !== 'goldfish' && action.player !== player) return;
  const ways = castWays(draft, player, card);
  const way = ways.find((w) => w.key === (action.way ?? ways.find((x) => !x.why)?.key));
  if (!way || way.why) return;
  const response = timingOf(draft, player) === 'response';
  const parts = partsOf(card);
  const item = makeItem(action.id, player, card, 'spell', parts.spell?.text ?? '', needsOf(card), {
    from: card.zone,
    fromIndex: card.zoneIndex,
    cost: {
      resonance: way.resonance,
      focus: 0,
      ...(way.banishes ? { reassemble: way.banishes } : {}),
      ...(parts.also?.sacrifice ? { sacrifice: parts.also.sacrifice } : {}),
      ...(parts.optional ? { optional: parts.optional } : {}),
    },
    ...(response ? { response: true } : opens(draft, player) ? { opener: true } : {}),
    ...(way.key === 'intervene' ? { intervened: true } : {}),
    ...(action.toCardId ? { aim: action.toCardId } : {}),
    ...(action.position ? { position: action.position } : {}),
    ...(way.key === 'consecrate' && parts.blessed?.counter ? { counter: parts.blessed.counter } : {}),
    ...(parts.spell?.byHand ? { byHand: true, todo: [] } : {}),
  });
  toStack(draft, card, player);
  (draft.pending ??= []).unshift(item);
  advanceItem(draft, item.id);
}

function toStack(draft: GameState, card: CardInstance, player: PlayerId) {
  if (card.owner !== player) {
    card.home ??= card.owner;
    card.owner = player;
  }
  card.zoneIndex = nextSharedZoneIndex(draft, 'chants');
  card.zone = 'chants';
  card.faceDown = false;
  card.exhausted = false;
  card.revealedTo = [];
}

/** Cast because something says so, from wherever it is, at this place on the stack. It's no Action, and asks for no Leyline of its affinity when it's paid for another way. */
export function castInstead(draft: GameState, id: string, player: PlayerId, card: CardInstance, at: number, free = true, then?: 'banish') {
  if (!spellable(card)) return;
  const resonance = free ? 0 : costOf(draft, player, card, false);
  const gap = missing(draft, trial(player, card, 'spell', needsOf(card)), needsOf(card)) ?? (canPayResonance(draft, player, resonance) ? null : `it needs ${resonance} Resonance`);
  if (gap) {
    pushLog(draft, player, `${card.name} can’t be cast: ${gap}`);
    return;
  }
  const parts = partsOf(card);
  const item = makeItem(id, player, card, 'spell', parts.spell?.text ?? '', needsOf(card), {
    from: card.zone,
    cost: { resonance, focus: 0, ...(parts.also?.sacrifice ? { sacrifice: parts.also.sacrifice } : {}) },
    ...(free ? { free: true } : {}),
    response: true,
    ...(then ? { after: then } : {}),
    ...(parts.spell?.byHand ? { byHand: true, todo: [] } : {}),
  });
  toStack(draft, card, player);
  (draft.pending ??= []).splice(at, 0, item);
}

/** Cast while something else resolves, for nothing: it goes on the stack, beneath what's still resolving. */
export function castFree(draft: GameState, parent: CardItem, card: CardInstance, then?: 'banish') {
  if (!hasAccess(draft, parent.player, card)) {
    pushLog(draft, parent.player, `${card.name} can’t be cast: you have no ${card.affinity} Leyline`);
    return;
  }
  castInstead(draft, `${parent.id}.${card.id}`, parent.player, card, draft.pending!.findIndex((p) => p.id === parent.id) + 1, true, then);
}

// ---------- Activated abilities ----------

export interface AbilityEntry {
  key: string;
  part: Part;
  label: string;
  resonance: number;
  focus: number;
  /** It's being used as a response, for its Intervene cost. */
  response: boolean;
  /** Happens on the spot: no Action, no stack. */
  immediate: boolean;
  edict: boolean;
  why: string | null;
}

/** Every activated ability a card has: printed, and given to it. */
function abilitiesOf(state: GameState, card: CardInstance): { key: string; part: Part }[] {
  const inDust = card.zone === 'dustrealm';
  if (!inDust && card.zone !== 'field' && card.zone !== 'leylineRow') return [];
  const ascended = isAscended(state, card.owner);
  const own = !inDust && silenced(state, card) ? [] : partsOf(card).activated.map((part, i) => ({ key: `a${i}`, part }));
  const given = inDust ? [] : givenTo(state, card).flatMap((text) => readText(text).activated.map((part) => ({ key: `g:${part.text}`, part })));
  return [...own, ...given].filter(({ part }) => !!part.fromDust === inDust && (!part.ascended || ascended) && !part.byHand);
}

const sure = (does: Effect[], kinds: string[]) => does.length > 0 && does.every((e) => kinds.includes(e.do));

/** Channel, and a Leyline's conditional Focus: used on the spot (Comprehensive Rules 7.2, 7.3). */
const onTheSpot = (card: CardInstance, part: Part) => sure(part.does, ['channel']) || (card.type === 'Leyline' && sure(part.does, ['focus']) && !part.cost?.resonance);

/** Its words, with what there is to choose from. */
function labelOf(part: Part): string {
  const pick = part.does[0];
  return pick?.do === 'modes' && /choose one$/i.test(part.text) ? `${part.text}: ${pick.modes.map((m) => m.text).join('; ')}` : part.text;
}

/** What a card in play can do when it's clicked, and why not. */
export function abilityMenu(state: GameState, player: PlayerId, card: CardInstance): AbilityEntry[] {
  if (card.owner !== player || state.scripted) return [];
  const at = timingOf(state, player);
  return abilitiesOf(state, card).map(({ key, part }) => {
    const cost: Cost = part.cost ?? {};
    const immediate = onTheSpot(card, part);
    const edict = !!cost.focus && card.type === 'Champion';
    const response = at === 'response';
    const extra = response && !immediate ? (part.intervene ?? 0) : 0;
    const resonance = (cost.resonance ?? 0) + extra;
    const focus = edict ? edictCost(state, player, cost.focus!) : (cost.focus ?? 0);
    return { key, part, label: spoken(labelOf(part)), resonance, focus, response, immediate, edict, why: whyNot(state, player, card, key, part, { at, immediate, edict, resonance, focus }) };
  });
}

function whyNot(state: GameState, player: PlayerId, card: CardInstance, key: string, part: Part, o: { at: ReturnType<typeof timingOf>; immediate: boolean; edict: boolean; resonance: number; focus: number }): string | null {
  const cost = part.cost ?? {};
  if (o.immediate) {
    const top = state.pending?.[0];
    if (top && top.stage === 'choose' && !(isCardItem(top) && top.doing.phase === 'announce')) return 'Finish what’s resolving first';
  } else {
    if (typeof o.at === 'object') return o.at.not;
    if (o.at === 'response' && part.intervene === undefined) return 'It can’t be used in response';
  }
  if (part.once && state.turnUse?.[player]?.once?.includes(`${card.id}:${key}`)) return 'Once each turn: already used';
  if (isFrozen(state, card)) return 'It’s frozen';
  if (cost.exhaust) {
    if (card.exhausted) return 'It’s exhausted';
    if (isBound(state, card)) return 'It’s Bound this turn';
  }
  if (cost.counter && !countersOn(card, cost.counter)) return `It has no ${cost.counter} counter`;
  if (o.edict && state.turnUse?.[player]?.noEdicts) return 'You can’t use Edicts this turn';
  if (o.focus > state.players[player].focus) return `Needs ${o.focus} Focus`;
  const v: View = { state, me: player, source: card };
  if (part.if && !part.if.every((c) => holds(v, c))) return 'Its condition isn’t met';
  const own = cost.exhaust && card.zone === 'leylineRow' ? 1 : 0;
  if (o.resonance && !canPayResonance(state, player, o.resonance + own)) return `Needs ${o.resonance} Resonance`;
  if (typeof cost.sacrifice === 'object') {
    const what = cost.sacrifice;
    if (!Object.values(state.cards).some((c) => matches(v, c, what))) return 'You have nothing to sacrifice';
  }
  return missing(state, trial(player, card, 'activated', part.does), part.does);
}

export function activateCard(draft: GameState, action: Extract<Action, { type: 'ACTIVATE' }>) {
  const card = draft.cards[action.cardId];
  if (!card || draft.scripted) return;
  const player = card.owner;
  if (draft.mode !== 'goldfish' && action.player !== player) return;
  const entry = abilityMenu(draft, player, card).find((a) => a.key === action.key);
  if (!entry || entry.why) return;
  const { part } = entry;
  const cost = part.cost ?? {};
  const onceKey = `${card.id}:${entry.key}`;
  if (part.once) (tallyOf(draft, player).once ??= []).push(onceKey);
  if (entry.immediate) {
    if (cost.exhaust) card.exhausted = true;
    const item = makeItem(action.id, player, card, 'note', '', part.does, { phase: 'resolve' });
    item.stage = 'choose';
    (draft.pending ??= []).unshift(item);
    if (!sure(part.does, ['channel'])) pushLog(draft, player, `${playerName(draft, player)} uses ${card.name}`);
    for (let i = 0; i < 5 && draft.pending?.some((p) => p.id === item.id); i += 1) advanceItem(draft, item.id);
    return;
  }
  const item = makeItem(action.id, player, card, 'activated', part.text, part.does, {
    cost: {
      resonance: entry.resonance,
      focus: entry.focus,
      ...(cost.exhaust ? { exhaust: true } : {}),
      ...(cost.counter ? { counter: cost.counter } : {}),
      ...(cost.sacrifice ? { sacrifice: cost.sacrifice } : {}),
      ...(cost.banishThis ? { banishThis: true } : {}),
    },
    ...(entry.response ? { response: true, ...(part.intervene !== undefined ? { intervened: true } : {}) } : opens(draft, player) ? { opener: true } : {}),
    ...(entry.edict ? { edict: true } : {}),
    ...(part.once ? { key: onceKey } : {}),
    ...(action.toCardId ? { aim: action.toCardId } : {}),
  });
  (draft.pending ??= []).unshift(item);
  advanceItem(draft, item.id);
}

// ---------- Once it's on the stack ----------

/** An Action has been taken: it's counted, and the pass that came before it no longer stands. */
export function tookAction(draft: GameState, player: PlayerId, what: NonNullable<NonNullable<GameState['turnUse']>[PlayerId]>['actions'] extends (infer A)[] | undefined ? A : never) {
  const use = tallyOf(draft, player);
  if (!draft.turnUse?.p1?.actions?.length && !draft.turnUse?.p2?.actions?.length) use.wentFirst = true;
  (use.actions ??= []).push(what);
  draft.actedSincePass = true;
  delete draft.passedOut;
  if (draft.mode !== 'goldfish') draft.acted = true;
  emit(draft, { e: 'acted', player });
}

/** Its cost is paid: what that uses up, and who hears of it. */
export function tidyCast(draft: GameState, item: CardItem) {
  const { doing: d, player } = item;
  const use = tallyOf(draft, player);
  const card = draft.cards[item.cardId];
  const spell = d.kind === 'spell';
  if (spell && card) {
    if (d.intervened && card.type === 'Chant') {
      if (use.nextChantQuick) delete use.nextChantQuick;
      else {
        const waived = interveneOf(draft, player, card)?.waivedBy;
        if (waived) (use.once ??= []).push(`${waived}:intervene`);
      }
    }
    if (!d.free && card.affinity === 'Divinity') delete use.divineLess;
  }
  if (!d.response && !d.free) tookAction(draft, player, spell ? 'cast' : d.edict ? 'edict' : 'ability');
  if (d.response || d.free) {
    // Anything waiting for both players to let it go by starts again.
    draft.pending?.forEach((p) => {
      if (p.doing?.kind !== 'window' || !draft.combat) return;
      p.doing.passes = 0;
      p.who = draft.combat.player === 'p1' ? 'p2' : 'p1';
    });
  }
  if (spell) emit(draft, { e: 'cast', player, card: snap(card ?? d.source!), chose: d.chose.slice(), ...(d.from ? { from: d.from } : {}) });
  // Played: whatever marked it has seen it go.
  if (spell && card?.marks) delete card.marks;
  if (d.edict) {
    use.edicts = (use.edicts ?? 0) + 1;
    use.lastEdict = JSON.parse(JSON.stringify(item));
  }
}

/** Could this player respond to anything right now: an Interrupt or Intervene they can pay for, or an ability with it? */
export function hasResponse(state: GameState, player: PlayerId): boolean {
  const as: GameState = { ...state, pending: [{ id: '?', player: player === 'p1' ? 'p2' : 'p1', cardId: '', ability: 'card', stage: 'answer', who: player }, ...(state.pending ?? [])] };
  return Object.values(state.cards).some((c) => {
    if (c.owner !== player) return false;
    if (c.zone === 'hand') return castWays(as, player, c).some((w) => !w.why);
    return (c.zone === 'field' || c.zone === 'leylineRow') && abilityMenu(as, player, c).some((a) => !a.immediate && !a.why);
  });
}

/** …as far as the other player could tell, who can't see their hand. */
export function mightRespond(state: GameState, player: PlayerId): boolean {
  if (cardsInZone(state, player, 'hand').length > 0 && canPayResonance(state, player, 1)) return true;
  return Object.values(state.cards).some((c) => c.owner === player && (c.zone === 'field' || c.zone === 'leylineRow') && partsOf(c).activated.some((a) => a.intervene !== undefined));
}

export { legalFor };
