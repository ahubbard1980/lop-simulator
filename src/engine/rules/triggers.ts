import { banishedTokens, movedCounters, tallyOf } from '../boardOps';
import type { Action } from '../actions';
import { isCreature } from '../creatureTypes';
import { isAscended } from '../keywords';
import { givenTo, isFrozen, playerStat, silenced } from '../stats';
import type { CardInstance, GameState, PlayerId } from '../types';
import { snap, type Happening, type Snap } from './events';
import { known, type CardItem } from './legal';
import type { Effect, Part, Trigger } from './parts';
import { partsOf, readText } from './read';
import { makeItem } from './run';
import { holds, matches, type View } from './truth';

// Triggered abilities: what just happened, and which cards care.
//
// After every step the game takes, the board before it and the board after
// are compared (whatHappened). Whatever caused a change — a card, a Lord, a
// player moving something by hand — the cards watching for it see the same
// thing. A few moments leave no trace on the board (damage, attacks, the turn
// ending); those are written down as they happen (events.ts emit).

const SEATS = ['p1', 'p2'] as const;
const inPlay = (c: CardInstance | undefined): boolean => !!c && (c.zone === 'field' || c.zone === 'leylineRow');

/** Actions that only put something right, rather than do anything. */
const FIXES = new Set<Action['type']>(['TAKE_BACK', 'CONCENTRATE_BACK', 'SETUP_GAME', 'MULLIGAN', 'KEEP_HAND', 'NEW_TURN']);

/** Everything that changed between two boards, as events. `by`: whose doing it was. */
export function whatHappened(prev: GameState, next: GameState, by: PlayerId, action: Action | null, resolving: boolean): Happening[] {
  const out: Happening[] = [];
  const sameTurn = prev.turn === next.turn;
  if (action && FIXES.has(action.type)) return next.happened ?? out;
  if (prev.cards !== next.cards) {
    const discards: Record<PlayerId, Snap[]> = { p1: [], p2: [] };
    const later: Happening[] = [];
    for (const was of Object.values(prev.cards)) {
      const now = next.cards[was.id];
      if (now === was) continue;
      if (inPlay(was) && !inPlay(now)) {
        out.push({ e: 'leave', card: was, player: was.owner, to: now?.zone ?? 'banished' });
        if (isCreature(was) && (now ? now.zone === 'dustrealm' : !banishedTokens.has(was.id))) out.push({ e: 'die', card: was, player: was.owner });
      } else if (was.zone === 'hand' && now?.zone === 'dustrealm') discards[was.owner].push(was);
    }
    for (const now of Object.values(next.cards)) {
      const was = prev.cards[now.id];
      if (now === was || !inPlay(now)) continue;
      const there = inPlay(was);
      if (!there) {
        out.push({ e: 'enter', card: now, player: now.owner, summoned: isCreature(now) });
        if (now.type === 'Leyline' && next.leylinePlayed?.[now.owner] === now.id) out.push({ e: 'leyline', player: now.owner, card: was?.marks ? { ...now, marks: was.marks } : now });
      } else if (now.exhausted && !was.exhausted) later.push({ e: 'exhaust', card: now, ...(resolving ? { by } : {}) });
      for (const [name, n] of Object.entries(now.counters)) {
        const more = n - (there ? (was.counters[name] ?? 0) : 0) - (movedCounters.get(`${now.id}|${name}`) ?? 0);
        if (more > 0) later.push({ e: 'counter', card: now, name, n: more, by });
      }
    }
    out.push(...later);
    SEATS.forEach((p) => discards[p].length && out.push({ e: 'discard', player: p, cards: discards[p] }));
  }
  for (const p of SEATS) {
    const use = next.turnUse?.[p];
    const was = sameTurn ? prev.turnUse?.[p] : undefined;
    if (use !== was) {
      const more = (k: 'drawn' | 'healed' | 'focus' | 'learned' | 'siphoned' | 'rolled' | 'edicts') => Math.max(0, (use?.[k] ?? 0) - (was?.[k] ?? 0));
      const total = (k: 'healed' | 'focus') => use?.[k] ?? 0;
      for (let i = 1; i <= more('drawn'); i += 1) out.push({ e: 'draw', player: p, nth: (was?.drawn ?? 0) + i });
      if (more('healed')) out.push({ e: 'life', player: p, n: more('healed'), total: total('healed') });
      if (more('focus')) out.push({ e: 'spend', player: p, n: more('focus'), total: total('focus') });
      if (more('learned')) out.push({ e: 'learn', player: p });
      if (more('siphoned')) out.push({ e: 'siphon', player: p });
      if (more('rolled')) out.push({ e: 'roll', player: p, dice: more('rolled') });
      if (more('edicts')) out.push({ e: 'edict', player: p });
    }
    const gained = next.players[p].focus - prev.players[p].focus;
    if (gained > 0) out.push({ e: 'focus', player: p, n: gained });
    if (sameTurn && (playerStat(next, p, 'intelligence') > playerStat(prev, p, 'intelligence') || playerStat(next, p, 'leadership') > playerStat(prev, p, 'leadership'))) out.push({ e: 'statUp', player: p });
  }
  return next.happened ? [...out, ...next.happened] : out;
}

// ---------- Who's watching ----------

interface Watcher {
  card: CardInstance;
  key: string;
  part: Part;
}

/** Every triggered ability working on this board. */
function watchers(state: GameState): Watcher[] {
  const out: Watcher[] = [];
  const up = { p1: isAscended(state, 'p1'), p2: isAscended(state, 'p2') };
  for (const card of Object.values(state.cards)) {
    if (!inPlay(card) || !card.rulesText && !card.temp && !isCreature(card)) continue;
    const add = (part: Part, key: string) => {
      // Words the game can't read that aren't about being summoned: the player watches for those.
      if (part.bare && part.byHand) return;
      if (part.kind === 'triggered' && part.when && (!part.ascended || up[card.owner])) out.push({ card, key: `${card.id}:${key}`, part });
    };
    const own = partsOf(card).triggered;
    if (own.length && !silenced(state, card) && !isFrozen(state, card)) own.forEach((part, i) => add(part, `t${i}`));
    if (isCreature(card)) givenTo(state, card).forEach((text) => readText(text).triggered.forEach((part) => add(part, `g:${part.text}`)));
  }
  return out;
}

/** What a trigger is about, if this event sets it off: the cards it goes on to call "it". Null if it doesn't. */
function setOffBy(state: GameState, t: Trigger, e: Happening, w: Watcher): CardInstance[] | null {
  const { card } = w;
  const me = card.owner;
  const v: View = { state, me, source: card };
  const is = (who: typeof t extends never ? never : Extract<Trigger, { who: unknown }>['who'], c: CardInstance) => (who === 'this' ? c.id === card.id : who === 'host' ? card.attachedTo === c.id : matches(v, c, who, true));
  switch (t.on) {
    case 'enter':
      return e.e === 'enter' && is(t.who, e.card) && (!t.cast || e.card.came?.cast) ? [e.card] : null;
    case 'leave':
      return e.e === 'leave' && e.card.id === card.id ? [e.card] : null;
    case 'die':
      return e.e === 'die' && is(t.who, e.card) && (!t.damagedByThis || e.card.hurtBy?.includes(card.id)) ? [e.card] : null;
    case 'attack': {
      if (e.e !== 'attack') return null;
      const them = e.cards.map((id) => state.cards[id]).filter((c): c is CardInstance => !!c && is(t.who, c));
      return them.length ? them : null;
    }
    case 'combat':
      return e.e === 'attack' && e.player === me ? [] : null;
    case 'combatEnd':
      return e.e === 'combatEnd' && e.player === me ? [] : null;
    case 'damage':
      if (e.e !== 'damage' || (t.combat && !e.combat)) return null;
      if (t.by === 'this' ? e.source?.id !== card.id : e.by !== me) return null;
      if (typeof t.by === 'object' && !(e.source && matches(v, e.source, t.by, true))) return null;
      if (t.to === 'enemy' ? e.target.zone !== 'nexusLord' || e.target.owner === me : !isCreature(e.target)) return null;
      return [e.target];
    case 'life':
      return e.e === 'life' && e.player === me ? [] : null;
    case 'healedTo':
      return e.e === 'life' && e.player === me && e.total >= t.atLeast && e.total - e.n < t.atLeast ? [] : null;
    case 'focusGained':
      return e.e === 'focus' && e.player === me ? [] : null;
    case 'spent':
      return e.e === 'spend' && e.player === me && e.total >= t.atLeast && e.total - e.n < t.atLeast ? [] : null;
    case 'draw':
      return e.e === 'draw' && e.player === me && e.nth === t.nth ? [] : null;
    case 'learn':
      return e.e === 'learn' && e.player === me ? [] : null;
    case 'roll':
      return e.e === 'roll' && e.player === me ? [] : null;
    case 'discard':
      return e.e === 'discard' && (t.enemy ? e.player !== me : e.player === me) ? e.cards : null;
    case 'cast':
      return e.e === 'cast' && e.player === me && e.card.id !== card.id && matches(v, e.card, t.what, true) && (!t.single || onlyOne(state, e.chose, t.single, v)) ? [e.card] : null;
    case 'chosen': {
      if (e.e !== 'chose' || e.player === me) return null;
      const them = e.cards.map((id) => state.cards[id]).filter((c): c is CardInstance => !!c && matches(v, c, t.what));
      return them.length ? them.slice(0, 1) : null;
    }
    case 'played':
      return (e.e === 'cast' || e.e === 'leyline') && e.card.marks?.includes(card.id) ? [e.card] : null;
    case 'edict':
      return e.e === 'edict' && e.player === me ? [] : null;
    case 'exhausted':
      return e.e === 'exhaust' && (!t.yours || e.by === me) && matches(v, e.card, t.what, true) ? [e.card] : null;
    case 'counter':
      return e.e === 'counter' && e.by === me && e.name.toLowerCase() === t.name.toLowerCase() ? [e.card] : null;
    case 'leyline':
      return e.e === 'leyline' && e.player === me && (!t.affinity || e.card.affinity === t.affinity) ? [e.card] : null;
    case 'statUp':
      return e.e === 'statUp' && e.player === me ? [] : null;
    case 'acted':
      return e.e === 'acted' && e.player === me ? [] : null;
    case 'turnStart':
    case 'turnEnd':
      return e.e === t.on ? [] : null;
  }
}

/** "…that chooses only one creature": exactly one of what it chose is one. */
const onlyOne = (state: GameState, chose: string[], what: Trigger extends never ? never : Extract<Trigger, { on: 'cast' }>['what'], v: View) =>
  [...new Set(chose)].filter((id) => state.cards[id] && matches(v, state.cards[id], what, true)).length === 1;

/** Nothing it says would happen: its conditions aren't met, and it isn't up to anything later. */
export function idle(v: View, does: Effect[]): boolean {
  return does.every((e) => e.do === 'if' && known(e.if) && idle(v, e.if.every((c) => holds(v, c)) ? e.then : (e.else ?? [])));
}

/** One trigger, ready for the stack. */
export function triggerItem(id: string, w: Watcher, about: CardInstance[], more: { dice?: number } = {}): CardItem {
  const item = makeItem(id, w.card.owner, w.card, 'triggered', w.part.text, w.part.does, {
    it: about.map((c) => c.id),
    about: about.map((c) => c.id),
    seen: about.map(snap),
    key: w.key,
    ...(w.card.came?.opener ? { opener: true } : {}),
    ...(w.card.came?.paidForIt ? { paidForIt: true } : {}),
    ...(w.part.byHand ? { byHand: true, todo: [] } : {}),
  });
  if (more.dice) item.doing.tally.dice = more.dice;
  return item;
}

/** Comes into play under someone's eye: which abilities these events set off, in Initiative order. */
export function triggersFor(prev: GameState, next: GameState, events: Happening[], id: string): CardItem[] {
  if (!events.length) return [];
  const now = watchers(next);
  const before = events.some((e) => e.e === 'leave' || e.e === 'die') ? watchers(prev) : [];
  const out: CardItem[] = [];
  const done = new Set<string>();
  const each = (list: Watcher[], which: (e: Happening) => boolean) => {
    for (const w of list) {
      if (w.part.once && next.turnUse?.[w.card.owner]?.once?.includes(w.key)) continue;
      const hits: { about: CardInstance[]; e: Happening }[] = [];
      for (const e of events) {
        if (!which(e)) continue;
        for (const t of w.part.when!) {
          const about = setOffBy(next, t, e, w);
          if (about) {
            const apart = t.on === 'discard' && !t.many && about.length > 1;
            if (apart) about.forEach((c) => hits.push({ about: [c], e }));
            else hits.push({ about, e });
            break;
          }
        }
      }
      if (!hits.length) continue;
      // "One or more…" and "the first time each turn" happen once, about all of them.
      const many = w.part.once || w.part.when!.some((t) => 'many' in t && t.many);
      const groups = many ? [{ about: [...new Map(hits.flatMap((h) => h.about).map((c) => [c.id, c])).values()], e: hits[0].e }] : hits;
      groups.forEach(({ about, e }) => {
        const item = triggerItem(`${id}.t${out.length}`, w, w.part.once && !w.part.when!.some((t) => 'many' in t && t.many) ? about.slice(0, 1) : about, e.e === 'roll' ? { dice: e.dice } : {});
        const v: View = { state: next, me: w.card.owner, source: next.cards[w.card.id] ?? w.card, on: about[0], doing: item.doing };
        if (w.part.if && !w.part.if.every((c) => holds(v, c))) return;
        if (!item.doing.byHand && idle(v, w.part.does)) return;
        if (w.part.once) done.add(`${w.card.owner}|${w.key}`);
        out.push(item);
      });
    }
  };
  const gone = (e: Happening) => e.e === 'leave' || e.e === 'die';
  each(before, gone);
  each(now, (e) => !gone(e));
  used.set(out, [...done]);
  return out.sort((a, b) => Number(a.player !== next.initiative) - Number(b.player !== next.initiative));
}

/** "The first time each turn" abilities that have just had their first time. */
const used = new WeakMap<CardItem[], string[]>();
export function queue(draft: GameState, items: CardItem[]) {
  used.get(items)?.forEach((k) => {
    const at = k.indexOf('|');
    (tallyOf(draft, k.slice(0, at) as PlayerId).once ??= []).push(k.slice(at + 1));
  });
  if (items.length) (draft.waiting ??= []).push(...items);
}

/** This card's start-of-turn abilities, for the list at the start of the turn. */
export function startsOf(state: GameState, card: CardInstance): Watcher[] {
  return watchersOn(state, card).filter(({ part }) => part.when?.some((t) => t.on === 'turnStart'));
}

function watchersOn(state: GameState, card: CardInstance): Watcher[] {
  return watchers(state).filter((w) => w.card.id === card.id);
}

/** Is there nothing for its start-of-turn abilities to do? */
export function startsIdle(state: GameState, card: CardInstance): boolean {
  const starts = startsOf(state, card);
  return (
    starts.length > 0 &&
    starts.every(({ part }) => {
      const v: View = { state, me: card.owner, source: card };
      return !part.byHand && ((!!part.if && !part.if.every((c) => holds(v, c))) || idle(v, part.does));
    })
  );
}
