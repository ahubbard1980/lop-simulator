import { produce } from 'immer';
import type { Action } from './actions';
import { banishedTokens, canPayResonance, goHome, movedCounters, payResonance, playerName, pushLog, tallyOf, cardsInZone } from './boardOps';
import { isCreature, isType } from './creatureTypes';
import { Fx, counters, lordOf, other, siphonFocus, type Ctx, type Pick, type Source } from './effects';
import { COMMON, LORDS, type Ability, type Carried, type Ev, type LordDef, type Option, type Step } from './lordAbilities';
import { LORD_TEXT, textKey } from './lordText';
import { isSeated, SEATS } from './leylineStep';
import { lordHasActed, lordCost } from './options';
import { countersOn } from './rules/truth';
import { protectionOf } from './stats';
import { activateCard, cast, timingOf, tookAction } from './rules/cast';
import { declareAttackers, declareBlockers } from './rules/combat';
import { autoLets, drive, letItBe } from './rules/flow';
import { isCardItem } from './rules/legal';
import { answerItem, counterItem, takeBack } from './rules/run';
import { queue, startsOf, triggerItem, triggersFor, whatHappened } from './rules/triggers';
import { die } from './rules/moves';
import { cardView } from './rules/view';
import { emit } from './rules/events';
import { noteResolved } from './rules/shown';
import type { CardInstance, GameState, Pending, PlayerId, TurnUse } from './types';

// Nexus Lord abilities in play (lordAbilities.ts says what each one does).
//
// Using one: the player picks it from their Lord's menu (lordMenu lists them,
// and why any can't be used), chooses what it needs, and the whole thing goes
// in as one LORD_ABILITY. The cost is paid there and then. The other player is
// asked to let it happen or respond — always, whatever they hold, so being
// asked gives nothing away — and it resolves when they say so. They can let
// everything through for the rest of the turn. With no one in the other seat
// (Goldfish), it resolves at once. Ascending works the same way.
//
// Triggers are found by comparing the board before and after each action
// (settle). Ones with nothing to decide just happen. The rest wait in
// GameState.pending for their player, and the Action can't be passed until
// the queue is empty.
//
// In the tutorial (`scripted`) none of this runs: its Lord is played by hand.

type Face = 'front' | 'back';

// ---------- Looking things up ----------

/** This Lord's entry — as long as its card still says what the entry was written from. */
export function lordDef(card: CardInstance | undefined): LordDef | undefined {
  if (!card || card.type !== 'NexusLord') return undefined;
  const name = card.name.split(',')[0];
  const def = LORDS[name];
  return def && LORD_TEXT[name] === textKey(card.rulesText, card.backRulesText) ? def : undefined;
}

const faceOf = (lord: CardInstance): Face => (lord.isFlipped ? 'back' : 'front');

function ascension(def: LordDef): Ability {
  return { id: 'ascend', kind: 'trigger', name: 'Ascension', text: `Ascend. ${def.ascend.reward}`, run: (x) => ascendNow(x, def) };
}

/** The ability a key names: "front.edict", "back.start", "front.ascend". */
function abilityOf(state: GameState, cardId: string, key: string): Ability | undefined {
  const def = lordDef(state.cards[cardId]);
  if (!def) return undefined;
  const [face, id] = key.split('.');
  if (id === 'ascend') return ascension(def);
  const side = def[face as Face];
  if (!side) return undefined;
  return side.abilities.find((a) => a.id === id) ?? (id === side.startOfTurn?.id ? side.startOfTurn : undefined);
}

/** Where a pending item has got to. */
function stepOf(state: GameState, item: Pending): Step | undefined {
  if (!item.step) return abilityOf(state, item.cardId, item.ability);
  return abilityOf(state, item.cardId, item.ability)?.steps?.[item.step] ?? COMMON[item.step];
}

export function ctxOf(state: GameState, item: Source): Ctx {
  return {
    state,
    me: item.player,
    enemy: other(item.player),
    who: item.who,
    lord: state.cards[item.cardId],
    picks: item.picks ?? [],
    n: item.n ?? 0,
    cardIds: item.cardIds ?? [],
  };
}

const sourceFor = (player: PlayerId, lord: CardInstance | undefined, ability: string, more: Carried = {}): Source => ({
  id: '',
  player,
  who: player,
  cardId: lord?.id ?? '',
  ability,
  ...more,
});

// ---------- Choosing ----------

export interface Choice {
  card: CardInstance;
  /** How many times it can be chosen. */
  cap: number;
  /** Protection: what choosing it costs on top, in Resonance. */
  extra: number;
}

/** What can be chosen for `pick` right now. `spare`: Resonance already spoken for by the cost. */
export function choicesFor(c: Ctx, pick: Pick, spare = 0): Choice[] {
  return pick.legal(c).flatMap((card) => {
    const cap = pick.each ? pick.each(card, c) : 1;
    const extra = !pick.list && !pick.free && card.owner === other(c.who) && card.zone !== 'nexusLord' ? protectionOf(c.state, card) : 0;
    if (cap <= 0 || (extra > 0 && !canPayResonance(c.state, c.who, spare + extra))) return [];
    return [{ card, cap, extra }];
  });
}

/** How many are needed and allowed, given what's there to choose. */
export function pickRange(c: Ctx, pick: Pick, choices: Choice[]): { min: number; max: number } {
  const room = choices.reduce((n, k) => n + k.cap, 0);
  const max = Math.min(room, typeof pick.max === 'number' ? pick.max : pick.max(c));
  return { min: Math.min(pick.min, max), max };
}

/** Are these picks allowed? What they add to the cost, or null if they aren't. */
export function checkPicks(c: Ctx, wanted: Pick[] | undefined, picks: string[][], spare: number): number | null {
  let extra = 0;
  const seen: string[][] = [];
  for (const [i, pick] of (wanted ?? []).entries()) {
    const at = { ...c, picks: seen.slice() };
    const choices = choicesFor(at, pick, spare + extra);
    const mine = picks[i] ?? [];
    const { min, max } = pickRange(at, pick, choices);
    if (mine.length < min || mine.length > max) return null;
    const times = new Map<string, number>();
    for (const id of mine) times.set(id, (times.get(id) ?? 0) + 1);
    if (pick.most !== undefined && times.size > pick.most) return null;
    if (pick.total && mine.reduce((n, id) => n + pick.total!.of(c.state.cards[id]), 0) > pick.total.max) return null;
    if (pick.fits?.(mine)) return null;
    for (const [id, n] of times) {
      const choice = choices.find((k) => k.card.id === id);
      if (!choice || n > choice.cap) return null;
      extra += choice.extra;
    }
    seen.push(mine);
  }
  return extra > 0 && !canPayResonance(c.state, c.who, spare + extra) ? null : extra;
}

// ---------- The Lord's menu ----------

export interface MenuEntry {
  key: string;
  ability: Ability;
  /** Its Focus cost as things stand (Throne of Burden, Helm of Foresight…). */
  focus: number;
  /** Why it can't be used, or null when it can. */
  why: string | null;
}

export interface LordMenu {
  entries: MenuEntry[];
  /** Its way to Ascension, while it hasn't. */
  ascend: { text: string; reward: string; have: number; need: number | null; ready: boolean; why: string | null } | null;
  /** Its card's text no longer matches what the game knows: played by hand. */
  byHand: boolean;
}

/** Has this "first time each turn" already happened? */
const did = (state: GameState, player: PlayerId, key: string) => !!state.turnUse?.[player]?.once?.includes(key);

/** What an ability of this Lord's costs in Focus now. Frost on the Lord adds 1 to any of them, however many counters there are. */
function focusCost(state: GameState, player: PlayerId, lord: CardInstance, ability: Ability): number {
  if (ability.kind === 'trigger' || ability.kind === 'ability') return 0;
  const cost = ability.focus ? lordCost(state, player, ability.focus, ability.kind === 'edict') : 0;
  return cost + (!ability.focus && counters(lord, 'Frost') > 0 ? 1 : 0);
}

/** Why no ability can be used at the moment, or null. */
function notNow(state: GameState, player: PlayerId): string | null {
  const at = timingOf(state, player);
  return typeof at === 'object' ? at.not : at === 'response' ? 'Finish what’s resolving first' : null;
}

function whyNot(state: GameState, player: PlayerId, lord: CardInstance, key: string, ability: Ability, focus: number): string | null {
  if (ability.kind === 'trigger') {
    if (state.pending?.length) return 'Finish what’s resolving first';
    if (ability.once && did(state, player, key)) return 'Already happened this turn';
  } else {
    const wait = notNow(state, player);
    if (wait) return wait;
    if (ability.once && did(state, player, key)) return 'Once each turn: already used';
  }
  if (ability.kind === 'edict' || ability.kind === 'ultimate') {
    if (lordHasActed(state, player)) return 'Your Lord has already acted this turn';
    if (state.turnUse?.[player]?.noEdicts || cardsInZone(state, player, 'chants').some((c) => /You cannot activate edicts or ultimates this turn/i.test(c.rulesText ?? ''))) return 'You can’t use Edicts or Ultimates this turn';
  }
  if (ability.kind === 'ultimate') {
    const record = state.lords?.[player];
    if (record?.ultimate) return 'Once each game: already used';
    if (record?.ascendedTurn === state.turn) return 'From the turn after you Ascend';
  }
  const have = state.players[player].focus;
  if (focus > have) return `Needs ${focus} Focus — you have ${have}`;
  if (ability.counters) {
    const [name, n] = ability.counters;
    const has = counters(lord, name);
    if (has < n) return `Needs ${n} ${name} counters — you have ${has}`;
  }
  if (ability.resonance && !canPayResonance(state, player, ability.resonance)) return `Needs ${ability.resonance} Resonance`;
  const c = ctxOf(state, sourceFor(player, lord, key));
  for (const pick of ability.picks ?? []) {
    const choices = choicesFor(c, pick, ability.resonance ?? 0);
    if (pick.min > 0 && choices.reduce((n, k) => n + k.cap, 0) < (pick.each ? pick.min : 1)) return pick.none ?? 'There is nothing to choose';
  }
  if (ability.kind === 'trigger' && ability.when && !ability.when(c)) return 'There is nothing for it to do';
  return null;
}

export function lordMenu(state: GameState, player: PlayerId): LordMenu | null {
  const lord = lordOf(state, player);
  if (!lord) return null;
  const def = lordDef(lord);
  if (!def) return { entries: [], ascend: null, byHand: true };
  const face = faceOf(lord);
  const entries = def[face].abilities
    .filter((a) => a.kind !== 'trigger' || a.manual)
    .map((ability): MenuEntry => {
      const key = `${face}.${ability.id}`;
      const focus = focusCost(state, player, lord, ability);
      return { key, ability, focus, why: whyNot(state, player, lord, key, ability, focus) };
    });
  const a = def.ascend;
  const ready = !lord.isFlipped && ascendReady(state, player, def);
  return {
    entries,
    ascend: lord.isFlipped
      ? null
      : {
          text: a.text,
          reward: a.reward,
          have: counters(lord, 'Ascension'),
          need: a.need ?? null,
          ready,
          why: !ready ? 'Not yet' : state.pending?.length ? 'Finish what’s resolving first' : null,
        },
    byHand: false,
  };
}

/** The picks an ability asks for as it's used (its own text's choices, made up front). */
export const abilityPicks = (state: GameState, cardId: string, key: string): Pick[] => abilityOf(state, cardId, key)?.picks ?? [];
export const abilityNamed = (state: GameState, cardId: string, key: string): Ability | undefined => abilityOf(state, cardId, key);

// ---------- What's waiting ----------

export interface PendingView {
  item: Pending;
  title: string;
  text: string;
  picks: Pick[];
  options: Option[] | null;
  may: boolean;
  ctx: Ctx;
  /** What was chosen for it, to show the player being asked. */
  targets: CardInstance[];
  /** Its controller can still take it back. */
  canTakeBack: boolean;
  /** A card's, not a Lord's: the question it's asking, Resonance its cost already takes, and the card. */
  ask?: string;
  spare?: number;
  source?: CardInstance;
}

/** What's waiting on a player now, ready to show. */
export function pendingView(state: GameState): PendingView | null {
  const item = state.pending?.[0];
  if (!item) return null;
  if (isCardItem(item)) return cardView(state, item);
  const lord = state.cards[item.cardId];
  const ability = abilityOf(state, item.cardId, item.ability);
  const step = stepOf(state, item);
  if (!step) return null;
  const ctx = ctxOf(state, item);
  const short = lord?.name.split(',')[0];
  const name = item.ability === 'learn' ? 'Learn' : item.ability.endsWith('.ascend') && item.step !== 'counted' ? 'Ascends' : (ability?.name ?? '');
  const question = item.step === 'counted' ? lordDef(lord)?.ascend.question : undefined;
  return {
    item,
    title: item.ability === 'learn' || !short ? name : name === 'Ascends' ? `${short} Ascends` : `${short} — ${name}`,
    text: question ?? (typeof step.text === 'function' ? step.text(ctx) : step.text),
    picks: item.stage === 'choose' ? (step.picks ?? []) : [],
    options: item.stage === 'choose' && step.options ? step.options(ctx) : null,
    may: !!step.may,
    ctx,
    targets: (item.picks ?? []).flat().map((id) => state.cards[id]).filter((c): c is CardInstance => !!c && (c.zone === 'field' || c.zone === 'leylineRow' || c.zone === 'nexusLord')),
    canTakeBack: item.stage === 'answer' && !item.responding && !!item.paid && !item.paid.final,
  };
}

// ---------- Carrying things out (inside the reducer) ----------

/** Ascends this player's Lord because something says so. */
export function ascendNowFor(draft: GameState, player: PlayerId, id: string) {
  const lord = lordOf(draft, player);
  const def = lordDef(lord);
  if (!lord || lord.isFlipped) return;
  if (def) ascendNow(new Fx(draft, { ...sourceFor(player, lord, 'front.ascend'), id: `${id}.ascend` }, 0, true), def);
  else lord.isFlipped = true;
}

function ascendReady(state: GameState, player: PlayerId, def: LordDef): boolean {
  const lord = lordOf(state, player);
  if (!lord || lord.isFlipped) return false;
  const a = def.ascend;
  // Its condition without counters, or enough of them put there by hand.
  return a.need ? counters(lord, 'Ascension') >= a.need : !!a.met?.(state, player);
}

function ascendNow(x: Fx, def: LordDef) {
  const lord = x.lord;
  if (!lord || lord.isFlipped) return;
  lord.isFlipped = true;
  delete lord.counters.Ascension;
  ((x.state.lords ??= {})[x.me] ??= {}).ascendedTurn = x.state.turn;
  x.log(`${lord.name} ascends!`);
  def.ascend.run(x);
}

/** Runs an item's step with what was chosen, then whatever it was on the way to. */
function carryOut(draft: GameState, item: Source & { then?: string }, opts: { option?: number; declined?: boolean; behind?: boolean } = {}) {
  const step = stepOf(draft, item as Pending);
  if (!step) return;
  const x = new Fx(draft, item, opts.option ?? 0, opts.behind);
  if (opts.declined) step.skip?.(x);
  else step.run(x);
  if (item.then) abilityOf(draft, item.cardId, item.ability)?.steps?.[item.then]?.run(x);
}

/** A copy of a Lord's Edict: carried out now with the same choices, or put on the stack at `at` to choose again. */
export function copyLord(draft: GameState, from: Pending, id: string, player: PlayerId, renew: boolean, at: number) {
  const item: Pending = { ...(JSON.parse(JSON.stringify(from)) as Pending), id, player, who: player };
  delete item.paid;
  delete item.responding;
  if (renew) {
    delete item.picks;
    delete item.step;
    delete item.then;
    (draft.pending ??= []).splice(at, 0, { ...item, stage: 'choose' });
    return;
  }
  carryOut(draft, item, { behind: true });
}

/** What else a Lord's ability could have chosen in this card's place. */
export function lordAlternatives(state: GameState, item: Pending, id: string): CardInstance[] {
  const wanted = abilityOf(state, item.cardId, item.ability)?.picks;
  const i = item.picks?.findIndex((p) => p.includes(id)) ?? -1;
  if (!wanted?.[i]) return [];
  const c = { ...ctxOf(state, item), picks: (item.picks ?? []).slice(0, i) };
  return choicesFor(c, wanted[i]).map((x) => x.card).filter((card) => !item.picks![i].includes(card.id));
}

/** Asks the other player about an ability, or carries it out when there's no one to ask. */
function offer(draft: GameState, item: Pending) {
  const asks = isSeated(draft, other(item.player)) && !draft.turnUse?.[other(item.player)]?.letAll;
  if (asks) (draft.pending ??= []).push({ ...item, stage: 'answer', who: other(item.player) });
  else {
    // Noted all the same, so the screen shows it on the stack and resolving (ChantsZone.tsx).
    noteResolved(draft, item, (item.picks ?? []).flat());
    carryOut(draft, item, { behind: true });
  }
}

/** A trigger goes on the stack the way card triggers do (§5.1): it waits with them for what's resolving to finish, then goes on top, the Initiative player's above the other's. */
function stack(draft: GameState, item: Pending) {
  const w = (draft.waiting ??= []);
  if (item.player !== draft.initiative) return void w.push(item);
  const i = w.findIndex((p) => p.player !== item.player);
  w.splice(i < 0 ? w.length : i, 0, item);
}

/** A trigger happens: at once if there's nothing to decide, otherwise it goes on the stack. */
function fire(draft: GameState, id: string, player: PlayerId, lord: CardInstance, key: string, ability: Ability, carried: Carried = {}) {
  const source = { ...sourceFor(player, lord, key, carried), id };
  if (ability.when && !ability.when(ctxOf(draft, source))) return;
  if (ability.picks || ability.options) stack(draft, { ...source, stage: 'choose' });
  else carryOut(draft, source, { behind: true });
}

/** The reducer's half of every action in this file. */
export function applyPending(draft: GameState, action: Action) {
  switch (action.type) {
    case 'LORD_ABILITY':
      return activate(draft, action);
    case 'ANSWER_ABILITY': {
      const item = draft.pending?.[0];
      if (!item || item.id !== action.item || item.stage !== 'answer') return;
      // A creature no one could answer: the caster's screen lets it resolve after its moment on the stack.
      const unanswerable = action.answer === 'ok' && !action.letAll && autoLets(draft, item) && mayAct(draft, action.player, item.player);
      if (!unanswerable && !mayAct(draft, action.player, item.who)) return;
      if (isCardItem(item) && action.answer !== 'respond') {
        if (action.answer === 'countered' && item.doing.kind !== 'window') {
          pushLog(draft, item.who, `${describe(draft, item)} is countered`);
          counterItem(draft, item);
          return;
        }
        delete item.responding;
        if (action.letAll) tallyOf(draft, item.who).letAll = true;
        letItBe(draft, item);
        return;
      }
      const what = describe(draft, item);
      if (action.answer === 'respond') {
        if (item.responding) return;
        item.responding = true;
        pushLog(draft, item.who, `${playerName(draft, item.who)} responds to ${what}`);
        return;
      }
      draft.pending!.shift();
      if (action.answer === 'countered') {
        pushLog(draft, item.who, `${what} is countered`);
      } else {
        if (action.letAll) tallyOf(draft, item.who).letAll = true;
        noteResolved(draft, item, (item.picks ?? []).flat());
        carryOut(draft, item);
      }
      tidy(draft);
      return;
    }
    case 'CAST':
      return cast(draft, action);
    case 'ACTIVATE':
      return activateCard(draft, action);
    case 'DECLARE_ATTACKERS':
      return declareAttackers(draft, action);
    case 'DECLARE_BLOCKERS':
      return declareBlockers(draft, action);
    case 'TAKE_BACK': {
      const item = draft.pending?.[0];
      if (item && isCardItem(item)) {
        if (item.id === action.item && mayAct(draft, action.player, item.player)) takeBack(draft, item);
        return;
      }
      if (!item || item.id !== action.item || item.stage !== 'answer' || item.responding || !item.paid || item.paid.final || !mayAct(draft, action.player, item.player)) return;
      draft.pending!.shift();
      refund(draft, item);
      pushLog(draft, item.player, `${playerName(draft, item.player)} takes back ${describe(draft, item)}`);
      tidy(draft);
      return;
    }
    case 'CHOOSE': {
      const item = draft.pending?.[0];
      if (!item || item.id !== action.item || item.stage !== 'choose' || !mayAct(draft, action.player, item.who)) return;
      if (isCardItem(item)) {
        answerItem(draft, item, action.picks, action.option);
        return;
      }
      const step = stepOf(draft, item);
      if (!step) return;
      if (step.options) {
        const pressed = step.options(ctxOf(draft, item)).find((o) => o.value === (action.option ?? 0));
        if (!pressed || pressed.off) return;
        draft.pending!.shift();
        carryOut(draft, item, { option: pressed.value, declined: pressed.value === 0 });
      } else if (action.picks) {
        const extra = checkPicks(ctxOf(draft, item), step.picks, action.picks, 0);
        if (extra === null) return;
        draft.pending!.shift();
        if (extra) payExtra(draft, item.who, extra);
        carryOut(draft, { ...item, picks: action.picks });
      } else {
        // Turned down — or left to be done by hand.
        draft.pending!.shift();
        if (!step.may) pushLog(draft, item.who, `${playerName(draft, item.who)} skips ${describe(draft, item)}`);
        carryOut(draft, item, { declined: true });
      }
      tidy(draft);
      return;
    }
    case 'LEARN': {
      const n = Math.min(action.count, cardsInZone(draft, action.player, 'deck').length);
      if (n <= 0 || draft.pending?.length) return;
      const x = new Fx(draft, { ...sourceFor(action.player, lordOf(draft, action.player), 'learn'), id: action.id });
      x.learn(n);
      return;
    }
    case 'SIPHON':
      if (action.count > 0) siphonFocus(draft, action.player, action.count);
      return;
  }
}

const mayAct = (state: GameState, player: PlayerId, who: PlayerId) => state.mode === 'goldfish' || player === who;

const describe = (state: GameState, item: Pending): string => {
  const lord = state.cards[item.cardId]?.name.split(',')[0] ?? 'the Lord';
  if (item.ability === 'learn') return 'Learn';
  if (isCardItem(item)) return item.doing.kind === 'window' ? 'combat' : (item.doing.source?.name ?? 'it');
  const ability = abilityOf(state, item.cardId, item.ability);
  return `${lord}'s ${ability?.name ?? 'ability'}`;
};

function tidy(draft: GameState) {
  if (!draft.pending?.length) delete draft.pending;
}

function payExtra(draft: GameState, player: PlayerId, extra: number): { tapped: string[]; channeled: number } {
  const paid = payResonance(draft, player, extra);
  pushLog(draft, player, `${playerName(draft, player)} pays ${extra} more Resonance for Protection`);
  return paid;
}

function activate(draft: GameState, action: Extract<Action, { type: 'LORD_ABILITY' }>) {
  const lord = draft.cards[action.cardId];
  if (!lord || lord.zone !== 'nexusLord' || draft.scripted) return;
  const player = lord.owner;
  if (!mayAct(draft, action.player, player)) return;
  const def = lordDef(lord);
  const [face, id] = action.ability.split('.');
  if (!def || face !== faceOf(lord)) return;
  if (id === 'ascend') {
    // From the menu: the condition is met, or the player says it is.
    if (!lord.isFlipped && !draft.pending?.some((p) => p.ability === action.ability && p.step !== 'counted')) announceAscension(draft, action.id, player, lord, def);
    return;
  }
  const ability = def[face as Face].abilities.find((a) => a.id === id);
  if (!ability || (ability.kind === 'trigger' && !ability.manual)) return;
  const focus = focusCost(draft, player, lord, ability);
  if (whyNot(draft, player, lord, action.ability, ability, focus)) return;
  const use = tallyOf(draft, player);
  if (ability.kind === 'trigger') {
    if (ability.once) (use.once ??= []).push(action.ability);
    fire(draft, action.id, player, lord, action.ability, ability);
    return;
  }
  const picks = action.picks ?? [];
  const source = { ...sourceFor(player, lord, action.ability), id: action.id, picks };
  const extra = checkPicks(ctxOf(draft, { ...source, picks: [] }), ability.picks, picks, ability.resonance ?? 0);
  if (extra === null) return;

  // The cost. Once it's paid it stays paid, even if the ability is countered.
  const paid: NonNullable<Pending['paid']> = {};
  if (focus) {
    draft.players[player].focus -= focus;
    use.focus = (use.focus ?? 0) + focus;
    paid.focus = focus;
  }
  const resonance = (ability.resonance ?? 0) + extra;
  if (resonance) Object.assign(paid, payResonance(draft, player, resonance));
  if (ability.counters) {
    const [name, n] = ability.counters;
    new Fx(draft, source).uncounter(lord, name, n);
    paid.counters = [{ cardId: lord.id, name, n }];
  }
  if (ability.payWith) paid.final = true;
  if (ability.kind === 'edict' || ability.kind === 'ultimate') {
    use.lordActed = true;
    use.edicts = (use.edicts ?? 0) + 1;
  }
  tookAction(draft, player, ability.kind === 'edict' || ability.kind === 'ultimate' ? ability.kind : 'ability');
  if (ability.kind === 'ultimate') ((draft.lords ??= {})[player] ??= {}).ultimate = draft.turn;
  if (ability.once) (use.once ??= []).push(action.ability);
  // What a copy of it would be made from (rules/special.ts).
  if (ability.kind === 'edict') use.lastEdict = JSON.parse(JSON.stringify({ ...source, stage: 'answer', who: other(player) }));
  else if (ability.kind === 'ultimate') delete use.lastEdict;

  const on = [...new Set(picks.flat())].map((c) => draft.cards[c]).filter((c) => c && c.zone !== 'hand' && c.zone !== 'deck');
  const names = on.map((c) => (c.zone === 'nexusLord' ? playerName(draft, c.owner) : c.name));
  const price = [focus ? `${focus} Focus` : '', resonance ? `${resonance} Resonance` : '', ability.counters ? `${ability.counters[1]} ${ability.counters[0]}` : ''].filter(Boolean).join(', ');
  pushLog(
    draft,
    player,
    `${playerName(draft, player)} uses ${describe(draft, { ...source, stage: 'choose' })}${price ? ` (${price})` : ''}${names.length ? `, choosing ${names.join(' and ')}` : ''}`,
  );
  if (ability.payWith) ability.payWith(new Fx(draft, source));
  const chosen = [...new Set(picks.flat())];
  if (chosen.length) emit(draft, { e: 'chose', player, item: action.id, cards: chosen });
  offer(draft, { ...source, stage: 'answer', paid });
}

function announceAscension(draft: GameState, id: string, player: PlayerId, lord: CardInstance, def: LordDef) {
  if (isSeated(draft, other(player)) && !draft.turnUse?.[other(player)]?.letAll) pushLog(draft, player, `${lord.name} is Ascending — ${def.ascend.reward}`);
  const item: Pending = { ...sourceFor(player, lord, 'front.ascend'), id: `${id}.ascend.${player}`, stage: 'answer' };
  if (isSeated(draft, other(player)) && !draft.turnUse?.[other(player)]?.letAll) stack(draft, { ...item, who: other(player) });
  else carryOut(draft, item, { behind: true });
}

function refund(draft: GameState, item: Pending) {
  const { paid } = item;
  if (!paid) return;
  const use = tallyOf(draft, item.player);
  if (paid.focus) {
    draft.players[item.player].focus += paid.focus;
    use.focus = Math.max(0, (use.focus ?? 0) - paid.focus);
  }
  paid.tapped?.forEach((id) => {
    if (draft.cards[id]) draft.cards[id].exhausted = false;
  });
  if (paid.channeled) use.channeled = (use.channeled ?? 0) + paid.channeled;
  paid.counters?.forEach(({ cardId, name, n }) => {
    const card = draft.cards[cardId];
    if (card) card.counters[name] = (card.counters[name] ?? 0) + n;
  });
  const ability = abilityOf(draft, item.cardId, item.ability);
  if (ability?.kind === 'edict' || ability?.kind === 'ultimate') {
    delete use.lordActed;
    use.edicts = Math.max(0, (use.edicts ?? 0) - 1);
  }
  use.actions?.pop();
  delete draft.acted;
  if (ability?.kind === 'ultimate') delete draft.lords?.[item.player]?.ultimate;
  if (ability?.once) use.once = use.once?.filter((k) => k !== item.ability);
}

/** A Lord's start-of-turn trigger has been clicked off the stack: carry it out. */
export function startOfTurn(draft: GameState, card: CardInstance | undefined, id: string) {
  if (!card || draft.scripted) return;
  // It may go straight on the stack or wait its turn there (stack()).
  const queued = () => [...(draft.pending ?? []), ...(draft.waiting ?? [])];
  const before = new Set(queued().map((p) => p.id));
  if (card.zone !== 'nexusLord') startOfCard(draft, card, id);
  else {
    const def = lordDef(card);
    const face = faceOf(card);
    const ability = def?.[face].startOfTurn;
    if (ability) fire(draft, id, card.owner, card, `${face}.${ability.id}`, ability);
  }
  // What it asks (which Knight, say) is the tray card's own question, not a second trigger.
  queued().forEach((p) => {
    if (!before.has(p.id)) p.fromTray = true;
  });
}

/** Any other card's. One the game can't read is the player's to carry out; they've just said it's done. */
function startOfCard(draft: GameState, card: CardInstance, id: string) {
  const items = startsOf(draft, card)
    .filter(({ part }) => !part.byHand)
    .map((w, i) => triggerItem(`${id}.s${i}`, w, []));
  if (items.length) (draft.pending ??= []).unshift(...items);
  if (card.counters.Animation) {
    const x = new Fx(draft, { ...sourceFor(card.owner, card, ''), id });
    x.uncounter(card, 'Animation');
    pushLog(draft, card.owner, `${card.name} loses an Animation counter (${card.counters.Animation ?? 0} left)`);
    if (!card.counters.Animation) die(draft, card, 'goes back to the Dustrealm');
  }
}

/** Is there anything for this Lord's start-of-turn trigger to do? (Undefined: it's not one the game knows.) */
export function startsWithSomething(state: GameState, card: CardInstance): boolean | undefined {
  const ability = lordDef(card)?.[faceOf(card)].startOfTurn;
  if (!ability || state.scripted) return undefined;
  const c = ctxOf(state, sourceFor(card.owner, card, ''));
  if (ability.when && !ability.when(c)) return false;
  return !ability.picks || choicesFor(c, ability.picks[0]).length > 0;
}

/** As the turn ends: what Lords do then. */
export function endOfTurnAbilities(draft: GameState, id: string) {
  [draft.initiative, other(draft.initiative)].forEach((p) => {
    const lord = lordOf(draft, p);
    const end = lord && lordDef(lord)?.[faceOf(lord)].endOfTurn;
    if (end) end(new Fx(draft, { ...sourceFor(p, lord, ''), id: `${id}.end.${p}` }));
  });
}

/** Turn Reset: damage, and everything that lasted "until end of turn". */
export function clearTurn(draft: GameState, _id: string) {
  Object.values(draft.cards).forEach((c) => {
    const back = c.temp?.find((t) => t.returnTo)?.returnTo;
    // Some of it lasts through the next turn, or for as long as a counter does.
    const kept = c.temp?.flatMap((t) => (t.nextTurn ? [{ ...t, nextTurn: undefined }] : t.whileCounter && countersOn(c, t.whileCounter) ? [t] : t.link && draft.links?.some((l) => l.id === t.link) ? [t] : []));
    if (kept?.length) c.temp = kept;
    else delete c.temp;
    delete c.damage;
    delete c.venomed;
    delete c.hurtBy;
    if (back && c.zone === 'field') {
      pushLog(draft, null, `${c.name} goes back to ${playerName(draft, back)}`);
      c.owner = back;
      if (c.home === back) delete c.home;
    }
  });
}

// ---------- Noticing what happened ----------

const NOTHING: TurnUse = {};

function evFor(prev: GameState, next: GameState, me: PlayerId, by: PlayerId, action: Action | null, moved: Map<string, number>): Ev {
  const enemy = other(me);
  const sameTurn = prev.turn === next.turn;
  const died: CardInstance[] = [];
  const entered: CardInstance[] = [];
  for (const c of Object.values(prev.cards)) {
    if (c.zone !== 'field' || c.owner !== me || !isCreature(c)) continue;
    const now = next.cards[c.id];
    if (now ? now.zone === 'dustrealm' : !banishedTokens.has(c.id)) died.push(c);
  }
  for (const c of Object.values(next.cards)) {
    if (c.zone === 'field' && c.owner === me && isCreature(c) && prev.cards[c.id]?.zone !== 'field') entered.push(c);
  }
  const was = (p: PlayerId) => (sameTurn ? prev.turnUse?.[p] : undefined) ?? NOTHING;
  const tally = (p: PlayerId) => next.turnUse?.[p] ?? NOTHING;
  const fresh = (p: PlayerId) => (tally(p).attacked ?? []).filter((id) => !was(p).attacked?.includes(id)).map((id) => next.cards[id]).filter((c): c is CardInstance => !!c);
  return { prev, next, action, me, enemy, by, died, entered, moved, was: was(me), use: tally(me), attacks: fresh(me), enemyAttacks: fresh(enemy) };
}

/** One player's Lord takes in what just happened. */
function react(draft: GameState, ev: Ev, id: string) {
  const lord = lordOf(draft, ev.me);
  const def = lordDef(lord);
  if (!lord || !def) return;
  const face = faceOf(lord);
  const mark = (key: string) => (tallyOf(draft, ev.me).once ??= []).push(key);

  if (face === 'front') {
    const a = def.ascend;
    const open = !(a.once && did(draft, ev.me, 'ascend'));
    const n = open && a.on ? Number(a.on(ev)) : 0;
    if (n > 0) {
      if (a.once) mark('ascend');
      new Fx(draft, { ...sourceFor(ev.me, lord, 'front.ascend'), id }).counter(lord, 'Ascension', a.once ? 1 : n);
    } else if (open && a.maybe?.(ev) && !draft.pending?.some((p) => p.step === 'counted')) {
      (draft.pending ??= []).push({ ...sourceFor(ev.me, lord, 'front.ascend'), id: `${id}.counted`, stage: 'choose', step: 'counted' });
    }
    // The condition has just been met.
    const before = lordOf(ev.prev, ev.me);
    if (before && !before.isFlipped && ascendReady(ev.next, ev.me, def) && !ascendReady(ev.prev, ev.me, def) && !draft.pending?.some((p) => p.cardId === lord.id && p.ability === 'front.ascend' && !p.step)) {
      announceAscension(draft, id, ev.me, lord, def);
    }
  }

  def[face].abilities.forEach((ability) => {
    if (!ability.on) return;
    const key = `${face}.${ability.id}`;
    if (ability.once && did(draft, ev.me, key)) return;
    const times = Number(ability.on(ev));
    if (!times) return;
    if (ability.once) mark(key);
    // It knows what set it off, or it happens once for each.
    if (ability.carry || ability.once) fire(draft, `${id}.${ability.id}`, ev.me, lord, key, ability, ability.carry?.(ev));
    else for (let i = 0; i < times; i += 1) fire(draft, `${id}.${ability.id}${i}`, ev.me, lord, key, ability);
  });
}

const LEFTOVERS = ['temp', 'damage', 'types', 'keywords', 'frostBy', 'venomed', 'hurtBy', 'attackedTurn', 'chosen', 'became', 'came'] as const;

/** Cards that changed places: what came into play this turn, and nothing temporary on what left it. */
function keepHouse(prev: GameState, next: GameState): GameState {
  const changed = Object.values(next.cards).filter((c) => {
    const before = prev.cards[c.id];
    if (before?.zone === c.zone) return false;
    return c.zone === 'field' ? isCreature(c) : LEFTOVERS.some((k) => c[k]) || (c.home && c.zone !== 'chants');
  });
  if (!changed.length) return next;
  return produce(next, (draft) => {
    changed.forEach(({ id }) => {
      const c = draft.cards[id];
      if (c.zone !== 'field') {
        if (c.zone !== 'leylineRow') LEFTOVERS.forEach((k) => delete c[k]);
        if (c.zone !== 'chants') goHome(c);
        return;
      }
      const use = tallyOf(draft, c.owner);
      use.arrivals = (use.arrivals ?? 0) + 1;
      if (c.type !== 'Token') use.summoned = true;
      if (draft.turnUse?.[c.owner]?.ursariRush && isType(c, 'Ursari')) {
        c.exhausted = false;
        (c.temp ??= []).push({ keyword: 'Rush' });
      }
    });
  });
}

/**
 * Everything an action set off: both Lords look at what changed, then at what
 * their own reactions changed, until nothing more happens.
 */
export function settle(prev: GameState, after: GameState, by: PlayerId, action: Action | null, id: string, depth = 0): GameState {
  if (after === prev || after.scripted || depth > 12) return after;
  const next = keepHouse(prev, after);
  const resolving = !!prev.pending?.length;
  const events = whatHappened(prev, next, by, action, resolving);
  const moved = new Map(movedCounters);
  movedCounters.clear();
  const triggers = triggersFor(prev, next, events, `${id}.${depth}`);
  const gained = events.filter((e) => e.e === 'focus').map((e) => e.player);
  let state = next;
  if (next.happened || triggers.length || gained.some((p) => !next.turnUse?.[p]?.gainedFocus)) {
    state = produce(next, (draft) => {
      delete draft.happened;
      gained.forEach((p) => (tallyOf(draft, p).gainedFocus = true));
      queue(draft, triggers);
    });
  }
  for (const p of [next.initiative, other(next.initiative)]) {
    if (!lordDef(lordOf(next, p))) continue;
    const ev = evFor(prev, next, p, by, action, moved);
    const before = state;
    state = produce(before, (draft) => react(draft, ev, `${id}.${depth}${p}`));
    state = settle(before, state, p, null, id, depth + 1);
  }
  return depth === 0 ? drive(state, id) : state;
}

/** A Lord's choice that turns out not to be one — nothing to choose, or only one thing it could be — is made on its own. Null when the player has to decide. */
export function lordStep(state: GameState, item: Pending): { by: PlayerId; run: (draft: GameState) => void } | null {
  const step = stepOf(state, item);
  let picks: string[][] | null = null;
  if (step?.options) return null;
  if (step) {
    const c = ctxOf(state, item);
    const first = step.picks?.[0];
    const choices = first ? choicesFor(c, first) : [];
    if (first && choices.length > 0) {
      const only = !step.may && !first.list && !first.wait && step.picks!.length === 1 && first.min === 1 && choices.length === 1 && choices[0].cap === 1 && !choices[0].extra && choices[0].card.owner === item.who;
      if (!only) return null;
      picks = [[choices[0].card.id]];
    }
  }
  return {
    by: item.player,
    run: (draft) => {
      draft.pending!.shift();
      if (picks) carryOut(draft, { ...item, picks });
      else if (step && !step.picks) carryOut(draft, item);
      else if (step) carryOut(draft, item, { declined: true });
      tidy(draft);
    },
  };
}

/** A Lord's ability no one answers: it happens. */
export function resolveLord(draft: GameState, item: Pending) {
  draft.pending!.shift();
  noteResolved(draft, item, (item.picks ?? []).flat());
  carryOut(draft, item);
  tidy(draft);
}

/** Whose doing an action is, for "when you…": the controller of the ability it moves along, or the player acting. */
export function doer(state: GameState, action: Action): PlayerId {
  const item = state.pending?.[0];
  if (item && (action.type === 'CHOOSE' || action.type === 'ANSWER_ABILITY') && action.item === item.id) return item.player;
  return action.player;
}

export { SEATS };
