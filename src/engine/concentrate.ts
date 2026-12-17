import type { Action } from './actions';
import { abilityNamed } from './pending';
import type { CardInstance, GameState } from './types';

// The Action Phase and the Concentrate phase after it.
//
// Players pass the Action by hand (Pass Action). Only playing a card,
// exhausting one, or spending Focus is an action (quietAction). Both
// players passing in a row without having done one (two "empty" passes)
// ends the Action Phase. One empty pass locks no one out: if the other
// player acts instead, the Action comes back to the first player as usual,
// to respond. Two empty passes in a row begin Concentrate: every card
// greys out except the Leylines each player can Concentrate with, and
// exhausting one of those gives its owner 1 Focus on its own (reducer.ts,
// TAP_CARD). A player who hasn't played a Leyline this turn can still play
// one here, and Concentrate with it if it's eligible and entered ready
// (leylineStep.ts). New Turn ends the phase once both players have pressed it;
// Back Up (CONCENTRATE_BACK) undoes it —
// those Leylines ready again, the Focus they gave is taken back, and the
// player who passed last has the Action again.

/**
 * Can this card Concentrate? A Leyline in the Leyline Row that prints the
 * Concentrate ability, of its owner's Nexus Lord's affinity — the basic
 * Leylines read "Activate only if your affinity is …" — or one that says it
 * works as any affinity (Leyline of Convergence). With no Lord to go by,
 * any Concentrate Leyline counts.
 */
export function canConcentrate(state: GameState, card: CardInstance): boolean {
  // An Edict or Ultimate rules out Concentrating the same turn.
  if (state.turnUse?.[card.owner]?.lordActed) return false;
  if (card.zone !== 'leylineRow' || !card.rulesText || !/\bconcentrate\b/i.test(card.rulesText)) return false;
  if (/any affinity/i.test(card.rulesText)) return true;
  const lord = Object.values(state.cards).find((c) => c.owner === card.owner && c.zone === 'nexusLord');
  if (!lord?.affinity) return true;
  return lord.affinity.toLowerCase() === card.affinity?.toLowerCase();
}

const abilityActs = (state: GameState, cardId: string, key: string) => {
  const ability = abilityNamed(state, cardId, key);
  return !!ability && ability.kind !== 'trigger';
};

/** Zones a card is played from: casting it from the hand, or from the Dustrealm or Banished when a card allows it. */
const PLAYED_FROM = new Set(['hand', 'dustrealm', 'banished']);

/**
 * Is this a move in the game — something that makes a pass not "empty"?
 * Only these are:
 *  - playing a card: from the hand (or the Dustrealm/Banished) onto the
 *    field or the Chants stack, or attaching one to a host;
 *  - exhausting a card that isn't a Leyline: attacking, or an ability;
 *  - spending Focus (an ability paid for with it).
 * Everything else is bookkeeping: Channeling (exhausting
 * Leylines), playing your Leyline, readying, life totals, Resonance, gaining
 * Focus, damage and other counters, tokens, draws, mills, moving cards to the
 * Dustrealm, Banished, hand or deck, reveals, dice, chat, arrows, setup.
 */
export function quietAction(state: GameState, action: Action): boolean {
  switch (action.type) {
    case 'MOVE_CARD': {
      const card = state.cards[action.cardId];
      if (!card) return true;
      return !(PLAYED_FROM.has(card.zone) && (action.toZone === 'field' || action.toZone === 'chants'));
    }
    case 'ATTACH_CARD':
      return false;
    case 'LORD_ABILITY':
      // An Edict, a Signature, an Ultimate. Ascending isn't an action, and nor is a trigger.
      return /\.ascend$/.test(action.ability) || !abilityActs(state, action.cardId, action.ability);
    case 'TAP_CARD': {
      const card = state.cards[action.cardId];
      return !action.exhausted || !card || card.zone === 'leylineRow' || card.exhausted;
    }
    case 'ADJUST_PLAYER_COUNTER':
      return action.counter !== 'focus' || action.delta >= 0;
    case 'SET_PLAYER_COUNTER':
      return action.counter !== 'focus' || action.value >= (state.players[action.targetPlayer]?.focus ?? 0);
    default:
      return true;
  }
}
