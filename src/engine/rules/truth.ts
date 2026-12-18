import type { CardInstance, Doing, GameState, PlayerId } from '../types';
import { affinityOf, isCreature, isType } from '../creatureTypes';
import { isAscended } from '../keywords';
import { playerStat, statsOf } from '../stats';
import { isLinked } from './lasting';
import type { Cond, Filter, Num } from './parts';

// Working out what a card's words come to on the board as it stands: how much
// an amount is, whether a condition holds, and what fits a description.

const other = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** Where something is being worked out from. */
export interface View {
  state: GameState;
  /** Whose card it is. */
  me: PlayerId;
  /** The card the words are on. */
  source?: CardInstance;
  /** The creature a bonus is being worked out for, or the one just chosen. */
  on?: CardInstance;
  doing?: Doing;
}

export function valueOf(v: View, n: Num): number {
  if (typeof n === 'number') return n;
  const { state, me, doing } = v;
  switch (n.of) {
    case 'stat': {
      let x = playerStat(state, n.enemy ? other(me) : me, n.stat) * (n.times ?? 1);
      if (n.half) x = n.half === 'up' ? Math.ceil(x / 2) : Math.floor(x / 2);
      return x + (n.plus ?? 0);
    }
    case 'roll':
      return doing?.roll ?? 0;
    case 'tally':
      return doing?.tally[n.name] ?? 0;
    case 'focusSpent':
      return state.turnUse?.[me]?.focus ?? 0;
    case 'enemyActions':
      return state.turnUse?.[other(me)]?.actions?.length ?? 0;
    case 'arrivals':
      return state.turnUse?.[me]?.arrivals ?? 0;
    case 'countersOnIt':
      return v.on ? countersOn(v.on, n.name) : 0;
    case 'rolls':
      return (doing?.rolls ?? []).filter((r) => r >= n.from && r <= n.to).length;
  }
}

export const countersOn = (card: CardInstance, name: string): number => {
  let total = 0;
  for (const [k, c] of Object.entries(card.counters)) if (k.toLowerCase() === name.toLowerCase()) total += c;
  return total;
};

export function holds(v: View, c: Cond): boolean {
  const { state, me, source, doing } = v;
  const use = state.turnUse?.[me];
  const theirs = state.turnUse?.[other(me)];
  switch (c.is) {
    case 'stat':
      return playerStat(state, me, c.stat) >= c.atLeast;
    case 'statOverEnemy':
      return playerStat(state, me, c.stat) > playerStat(state, other(me), c.stat);
    case 'life':
      return state.players[me].health >= c.atLeast;
    case 'focusSpent':
      return (use?.focus ?? 0) >= c.atLeast;
    case 'focus': {
      const have = state.players[me].focus;
      return c.under !== undefined ? have < c.under : have >= (c.atLeast ?? 0);
    }
    case 'noFocus':
      return state.players[other(me)].focus === 0;
    case 'healed':
      return (use?.healed ?? 0) >= c.atLeast;
    case 'learned':
      return !!use?.learned;
    case 'siphoned':
      return !!use?.siphoned;
    case 'summoned':
      return !!use?.arrivals;
    case 'rolled':
      return c.atLeast ? (use?.finals ?? []).some((n) => n >= c.atLeast!) : !!use?.rolled;
    case 'noEdicts':
      return !use?.edicts && !use?.lordActed;
    case 'enemyGainedFocus':
      return !!theirs?.gainedFocus;
    case 'initiative':
      return (state.initiative === me) !== !!c.enemy;
    case 'enemyAttacked':
      return !!theirs?.attacked?.length;
    case 'enemyAttackedFirst':
      // As this player attacks, the enemy already has.
      return !!theirs?.attacked?.length;
    case 'enemyOpenedWithCombat':
      return theirs?.actions?.[0] === 'combat';
    case 'enemyWentFirst':
      return !!theirs?.wentFirst;
    case 'control':
      return Object.values(state.cards).filter((x) => matches(v, x, c.what)).length >= c.atLeast;
    case 'itIs':
      return !!v.on && matches(v, v.on, c.what, true);
    case 'itHasCounter':
      return !!v.on && countersOn(v.on, c.name) > 0;
    case 'youControlHost': {
      const host = source?.attachedTo ? state.cards[source.attachedTo] : undefined;
      return host?.owner === me;
    }
    case 'thisHasCounters':
      return !!source && countersOn(source, c.name) >= c.atLeast;
    case 'thisExhausted':
      return !!source && source.exhausted !== !!c.not;
    case 'thisAttacked':
      return !!source && source.attackedTurn === state.turn;
    case 'ascended':
      return isAscended(state, me);
    case 'opener':
      return !!doing?.opener;
    case 'intervened':
      return !!doing?.intervened;
    case 'paidMore':
      return !!doing?.paidMore;
    case 'paidForIt':
      return !!doing?.paidForIt;
    case 'did':
      return !!doing?.did;
    case 'linked':
      return !!source && isLinked(state, source.id);
    case 'allUsed':
      return new Set(source?.used ?? []).size >= c.of;
    case 'not':
      return !holds(v, c.what);
  }
}

/** A type as it's listed on a card: "Soldiers", "Dragon Whelps", "Elf Soldiers". */
const singular = (w: string) => (/^(?:thralls|[a-z]*[^s]s)$/i.test(w) ? w.slice(0, -1) : w);

export function inGroup(card: CardInstance, types: string): boolean {
  if (!types) return true;
  return types
    .split(/\s*,\s*(?:and\s+)?|\s+and\s+/)
    .filter(Boolean)
    .some((name) => isType(card, singular(name)) || (name.includes(' ') && name.split(' ').every((w) => isType(card, singular(w)))));
}

const inPlay = (c: CardInstance) => c.zone === 'field' || c.zone === 'leylineRow';

/** Does this card fit the description? `anywhere`: as it was, wherever it has gone since. */
export function matches(v: View, card: CardInstance, f: Filter, anywhere = false): boolean {
  const { state, me, source } = v;
  if (card.zone === 'nexusLord') return (f.kinds.includes('enemy') && card.owner !== me) || (f.kinds.includes('you') && card.owner === me);
  if (!anywhere) {
    const onStack = f.zone === 'stack' || (!f.zone && f.kinds.every((k) => k === 'chant' || k === 'spell' || k === 'edict' || k === 'ritual'));
    if (onStack ? card.zone !== 'chants' : f.zone ? card.zone !== f.zone : !inPlay(card)) return false;
  }
  const kind = f.kinds.some((k) => {
    switch (k) {
      case 'creature':
        return isCreature(card) && !card.attachedTo;
      case 'permanent':
      case 'card':
        return true;
      case 'enchantment':
        return card.type === 'Enchantment' || card.type === 'Ancient Enchantment';
      case 'relic':
        return card.type === 'Relic' || card.type === 'Ancient Relic';
      case 'leyline':
        return card.type === 'Leyline';
      case 'chant':
      case 'ritual':
        return card.type === 'Chant';
      case 'spell':
        return card.type !== 'Leyline';
      case 'armament':
        return card.type === 'Relic' && /\barm(?:ed)?\b/i.test(card.rulesText ?? '');
      default:
        return false;
    }
  });
  if (!kind) return false;
  if (f.side && (card.owner === me) !== (f.side === 'yours')) return false;
  if (f.others && source && source.id === card.id) return false;
  if (f.except && v.doing?.it.includes(card.id)) return false;
  if (f.types && !inGroup(card, f.types)) return false;
  if (f.affinity && affinityOf(card) !== f.affinity) return false;
  if (f.notAffinity && affinityOf(card) === f.notAffinity) return false;
  if (f.exhausted && !card.exhausted) return false;
  if (f.token && card.type !== 'Token') return false;
  if (f.non?.includes('token') && card.type === 'Token') return false;
  if (f.non?.includes('champion') && card.type === 'Champion') return false;
  if (f.non?.includes('leyline') && card.type === 'Leyline') return false;
  if (f.counter && !countersOn(card, f.counter)) return false;
  if (f.fighting) {
    const fights = state.combat?.attacks ?? [];
    const attacking = fights.some((a) => a.cardId === card.id);
    const blocking = fights.some((a) => a.blockers.includes(card.id));
    if (!((attacking && f.fighting.includes('attacking')) || (blocking && f.fighting.includes('blocking')))) return false;
  }
  const within = (n: number, limit: { max: Num; under?: boolean }) => (limit.under ? n < valueOf(v, limit.max) : n <= valueOf(v, limit.max));
  if (f.cost && !within(card.cost ?? 0, f.cost)) return false;
  if (f.totalCost !== undefined && (card.cost ?? 0) > valueOf(v, f.totalCost)) return false;
  if (f.attack && !within(statsOf(state, card)?.attack ?? 0, f.attack)) return false;
  return true;
}
