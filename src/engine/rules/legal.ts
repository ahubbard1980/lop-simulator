import type { Pick as CardPick } from '../effects';
import { isCreature } from '../creatureTypes';
import { has } from '../stats';
import type { CardInstance, GameState, Pending, PlayerId } from '../types';
import type { Cond, Effect, Filter } from './parts';
import { copySource } from './special';
import { holds, matches, valueOf, type View } from './truth';

// What can be chosen, and in what words it's asked.

export type CardItem = Pending & { doing: NonNullable<Pending['doing']> };
export const isCardItem = (item: Pending | undefined): item is CardItem => !!item?.doing;

const other = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** Where an ability's words are read from: its controller, and the card it's on (as it was, if it has gone). */
export function viewOf(state: GameState, item: CardItem, on?: CardInstance): View {
  return { state, me: item.player, source: state.cards[item.cardId] ?? item.doing.source, on, doing: item.doing };
}

type Choose = Extract<Effect, { do: 'choose' }>;

/** Is this stack entry an Edict? */
const isEdict = (item: Pending) => (item.doing ? !!item.doing.edict : /\.edict$/.test(item.ability));

/** The spells and Edicts on the stack that can be chosen, each by its card. */
function onStack(state: GameState, item: CardItem, what: Filter): CardInstance[] {
  return (state.pending ?? []).flatMap((p) => {
    if (p.id === item.id || p.stage !== 'answer' || p.doing?.kind === 'window') return [];
    const card = state.cards[p.cardId];
    if (!card) return [];
    if (isEdict(p)) return what.kinds.includes('edict') ? [card] : [];
    if (p.doing?.kind !== 'spell') return [];
    return matches(viewOf(state, item), card, { ...what, zone: 'stack', kinds: what.kinds.filter((k) => k !== 'edict') }) ? [card] : [];
  });
}

const STACKED = new Set(['spell', 'chant', 'edict', 'ritual']);

/** Everything this could choose right now. */
export function legalFor(state: GameState, item: CardItem, e: Choose): CardInstance[] {
  const { doing, player } = item;
  const { what } = e;
  const chooser = e.by === 'enemy' ? other(player) : player;
  if (!what.zone && what.kinds.every((k) => STACKED.has(k))) return onStack(state, item, what);
  const v = viewOf(state, item);
  const v2 = e.by === 'enemy' && what.zone === 'hand' ? { ...v, me: chooser } : v;
  const among = e.of === 'it' ? new Set(doing.it) : null;
  const spell = doing.kind === 'spell' ? item.cardId : '';
  const out: CardInstance[] = [];
  for (const c of Object.values(state.cards)) {
    if (c.id === spell || (among && !among.has(c.id))) continue;
    if (c.zone === 'nexusLord') {
      if (what.kinds.includes('enemy') && c.owner !== player && !state.turnUse?.[c.owner]?.veiled) out.push(c);
      continue;
    }
    // A hand: the chooser's own, or ("you choose a card from it") the enemy's.
    if (what.zone === 'hand' && c.owner !== (what.side === 'enemy' && !e.by ? other(chooser) : chooser)) continue;
    if (!matches(v2, c, what)) continue;
    // Veil: nothing an enemy uses can choose it.
    // (§10.8: Chants and abilities — a Sigil or other permanent being cast onto it isn't stopped.)
    if (!what.zone && c.owner !== chooser && has(state, c, 'Veil') && !(doing.kind === 'spell' && doing.source && doing.source.type !== 'Chant')) continue;
    out.push(c);
  }
  return out.sort((a, b) => Number(a.owner !== chooser) - Number(b.owner !== chooser) || a.zoneIndex - b.zoneIndex);
}

/** How many to choose. */
export const howMany = (state: GameState, item: CardItem, e: Choose): number => Math.max(0, valueOf(viewOf(state, item), e.n));

const PLURAL: Record<string, string> = { enemy: 'enemies', card: 'cards' };
const SMALL = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];

/** "an exhausted enemy creature with cost 3 or less" */
export function describe(f: Filter, n = 1): string {
  const many = n !== 1;
  const kinds = f.types
    ? many ? f.types : f.types.replace(/s$/, '')
    : f.kinds.map((k) => (k === 'enemy' && f.kinds.length > 1 ? 'the enemy' : many ? (PLURAL[k] ?? `${k}s`) : k)).join(' or ');
  const words = [
    f.others ? 'other' : '',
    f.fighting?.join(' or '),
    f.exhausted ? 'exhausted' : '',
    f.side === 'enemy' && !f.zone && !f.kinds.includes('enemy') ? 'enemy' : '',
    f.non?.map((x) => `non-${x}`).join(', '),
    f.affinity?.toLowerCase() ?? '',
    kinds,
    f.side === 'yours' && !f.zone ? 'you control' : '',
    f.zone === 'dustrealm' ? `in ${f.side === 'enemy' ? "the enemy's" : 'your'} Dustrealm` : f.zone === 'hand' ? (f.side === 'enemy' ? "in the enemy's hand" : 'in your hand') : f.zone === 'deck' ? 'in your deck' : '',
    f.counter ? `with ${/^[AEIOU]/i.test(f.counter) ? 'an' : 'a'} ${f.counter} counter` : '',
  ].filter(Boolean);
  return words.join(' ');
}

const article = (s: string) => (/^(?:the |other )/.test(s) ? s.replace(/^other /, 'another ') : `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`);

export function askFor(state: GameState, item: CardItem, e: Choose): string {
  // Asked of the other player, theirs is yours.
  if (e.by === 'enemy' && e.what.side === 'enemy') return askFor(state, item, { ...e, by: undefined, what: { ...e.what, side: 'yours' } });
  const n = howMany(state, item, e);
  if (e.share) return `Divide ${e.share} ${e.unit ?? 'damage'}${e.unit && e.unit !== 'damage' && e.share !== 1 ? 's' : ''} among ${n >= 9 ? '' : `up to ${SMALL[n] ?? n} `}${describe(e.what, 2)}`;
  const what = n === 1 ? article(describe(e.what)) : `${SMALL[n] ?? n} ${describe(e.what, n)}`;
  return `Choose ${e.upTo ? (n === 1 ? `up to one ${describe(e.what)}` : `up to ${what}`) : what}`;
}

/** The choice, as the prompt on screen takes it (effects.ts Pick). */
export function pickFor(state: GameState, item: CardItem, e: Choose): CardPick {
  const n = howMany(state, item, e);
  const { totalCost } = e.what;
  const stacked = e.what.zone === 'stack' || (!e.what.zone && e.what.kinds.every((k) => STACKED.has(k)));
  const legal = stacked ? legalFor(state, item, e) : [];
  return {
    prompt: askFor(state, item, e),
    min: e.upTo && !e.share ? 0 : e.share ?? n,
    max: e.share ?? n,
    legal: () => legalFor(state, item, e),
    none: `There is no ${describe(e.what)} to choose`,
    // Off the board they're laid out to choose from; so are Chants, which overlap on their stack.
    ...(e.what.zone || stacked ? { list: true } : {}),
    ...(n === 1 && !e.upTo && legal.length === 1 ? { start: [legal[0].id] } : {}),
    ...(e.share ? { each: () => e.share!, unit: e.unit, most: n } : {}),
    ...(totalCost !== undefined ? { total: { max: valueOf(viewOf(state, item), totalCost), of: (c: CardInstance) => c.cost ?? 0, name: 'Resonance cost' } } : {}),
  };
}

// ---------- Can it be used at all? ----------

/** Not knowable until the moment comes. */
const LATER = new Set(['did']);
export const known = (conds: Cond[]): boolean => conds.every((c) => !LATER.has(c.is) && (c.is !== 'not' || known([c.what])));

/** Does it ask for choices as it's used, rather than as it resolves? */
export function asksNow(e: Effect): boolean {
  if (e.do === 'choose') return !e.late && !e.by;
  if (e.do === 'modes') return true;
  if (e.do === 'if') return e.then.some(asksNow) || !!e.else?.some(asksNow);
  return false;
}

/** Once these come up, whatever is chosen after them waits for how they turn out. */
export const turnsOn = (e: Effect): boolean => e.do === 'roll' || e.do === 'may' || (e.do === 'if' && (!known(e.if) || [...e.then, ...(e.else ?? [])].some(turnsOn)));

/** Something it has to choose, with nothing there to choose: what's missing, or null. */
export function missing(state: GameState, item: CardItem, does: Effect[]): string | null {
  for (const e of does) {
    if (e.do === 'choose' && !e.late && !e.by && !e.upTo && e.of !== 'it') {
      const n = howMany(state, item, e);
      const there = legalFor(state, item, e).length;
      if (n > 0 && there < (e.share ? 1 : item.doing.kind === 'triggered' ? 1 : n)) return `There is no ${describe(e.what)} to choose`;
    } else if (e.do === 'copy') {
      if (!copySource(state, item)) return 'There is nothing to copy';
    } else if (e.do === 'moveCounter') {
      if (!Object.values(state.cards).some((c) => c.zone === 'field' && isCreature(c) && (c.counters[e.name] ?? 0) > 0)) return `No creature has a ${e.name === '-1/-1 Mutate' ? 'Mutate' : e.name} counter`;
    } else if (e.do === 'modes') {
      if (e.modes.every((m) => missing(state, item, m.does))) return missing(state, item, e.modes[0].does);
    } else if (e.do === 'if' && known(e.if) && asksNow(e)) {
      const branch = e.if.every((c) => holds(viewOf(state, item), c)) ? e.then : (e.else ?? []);
      const gap = missing(state, item, branch);
      if (gap) return gap;
    }
    if (turnsOn(e)) return null;
  }
  return null;
}

/** What a Sigil can go on: "Enchanted creature", "Enchanted creature, enchantment or relic". Null for anything that stands alone. */
export function hostFor(card: Pick<CardInstance, 'type' | 'rulesText'>): Filter | null {
  if (card.type !== 'Enchantment') return null;
  const m = /\benchanted (creature(?:, enchantment or relic)?)\b/i.exec(card.rulesText ?? '');
  return m && { kinds: /relic/i.test(m[1]) ? ['creature', 'enchantment', 'relic'] : ['creature'] };
}

export const isFighting = (state: GameState, card: CardInstance): boolean => isCreature(card) && !!state.combat?.attacks.some((a) => a.cardId === card.id || a.blockers.includes(card.id) || a.prey === card.id);

/** Players can't gain Focus from triggered abilities while something in play says so. */
export const noTriggeredFocus = (state: GameState): boolean =>
  Object.values(state.cards).some((c) => (c.zone === 'field' || c.zone === 'leylineRow') && /Players can't gain focus from triggered abilities/i.test(c.rulesText ?? ''));
