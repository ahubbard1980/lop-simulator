import { pushLog, sendToDustrealm } from '../boardOps';
import { isCreature } from '../creatureTypes';
import { statsOf } from '../stats';
import type { CardInstance, GameState } from '../types';
import { leaveCombat } from './combat';
import { anyLinkOver, endLinks } from './lasting';
import { hostFor } from './legal';
import { destroy, die, release } from './moves';

// State-based checks: what the rules themselves put right, as soon as
// nothing is partway through resolving.

const inPlay = (c: CardInstance | undefined): boolean => !!c && (c.zone === 'field' || c.zone === 'leylineRow');

/** Only one of it can be controlled: a Champion, an Ancient, or a card that says so. */
const isUnique = (c: CardInstance) => /^(?:Champion|Ancient)/.test(c.type) || /^You may control only one /im.test(c.rulesText ?? '');

/** Anything to put right? Cheap enough to ask after every step. */
export function needsChecks(state: GameState): boolean {
  const seen = new Set<string>();
  const { combat } = state;
  if (combat) {
    const ok = (id: string, side: boolean) => state.cards[id]?.zone === 'field' && (state.cards[id].owner === combat.player) === side;
    if (combat.attacks.some((a) => !ok(a.cardId, true) || a.blockers.some((b) => !ok(b, false)))) return true;
  }
  if (anyLinkOver(state)) return true;
  for (const c of Object.values(state.cards)) {
    if (c.zone === 'banished' && c.heldBy && c.heldBy !== 'turn' && !inPlay(state.cards[c.heldBy])) return true;
    if (!inPlay(c)) continue;
    if (isUnique(c)) {
      const key = `${c.owner}|${c.name}`;
      if (seen.has(key)) return true;
      seen.add(key);
    }
    if (c.attachedTo && !hostStands(state, c)) return true;
    if (dying(state, c)) return true;
  }
  return false;
}

const hostStands = (state: GameState, c: CardInstance) => {
  const host = state.cards[c.attachedTo!];
  return inPlay(host) || host?.zone === 'nexusLord';
};

/** Why this creature can't stay: no Defense left, or lethal damage. */
function dying(state: GameState, c: CardInstance): 'dies' | 'destroyed' | null {
  if (c.zone !== 'field' || !isCreature(c) || c.attachedTo) return null;
  const now = statsOf(state, c);
  if (now && now.defense <= 0) return 'dies';
  if (state.turnUse?.[c.owner]?.unbreakable) return null;
  if (c.venomed || (now && (c.damage ?? 0) >= now.defense)) return 'destroyed';
  return null;
}

export function putRight(draft: GameState) {
  // All at once: everything that's dying is, before any of it has gone.
  const fates = Object.values(draft.cards).flatMap((c) => {
    const fate = dying(draft, c);
    return fate ? [{ c, fate }] : [];
  });
  fates.forEach(({ c, fate }) => (fate === 'dies' ? die(draft, c, 'has no defense left and dies') : destroy(draft, c)));

  // The newest of two that can't both stay is the one kept.
  const kept = new Map<string, CardInstance>();
  for (const c of Object.values(draft.cards).filter((x) => inPlay(x) && isUnique(x)).sort((a, b) => (b.arrivedTurn ?? 0) - (a.arrivedTurn ?? 0) || b.zoneIndex - a.zoneIndex)) {
    const key = `${c.owner}|${c.name}`;
    if (!kept.has(key)) kept.set(key, c);
    else die(draft, c, 'goes to the Dustrealm: only one can be controlled');
  }
  for (const c of Object.values(draft.cards)) {
    if (!inPlay(c) || !c.attachedTo || hostStands(draft, c)) continue;
    // An Armament stays, with no one wearing it. A Sigil has nothing to be on.
    if (hostFor(c)) {
      pushLog(draft, null, `${c.name} has nothing to stay on`);
      sendToDustrealm(draft, c);
    } else c.attachedTo = undefined;
  }
  release(draft, (by) => by === 'turn' || inPlay(draft.cards[by]));
  // What lasted only as long as a card stayed as it was.
  endLinks(draft);
  leaveCombat(draft);
}
