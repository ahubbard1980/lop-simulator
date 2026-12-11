import type { Action } from './actions';
import type { CardInstance, GameState } from './types';

// The Concentrate phase. Once both players pass in a row without doing
// anything (an "empty" pass — see quietAction), the board goes to
// Concentrate: every card greys out except the Leylines each player can
// Concentrate with, and exhausting one of those gives its owner 1 Focus on
// its own (reducer.ts, TAP_CARD). New Turn ends the phase; Back Up
// (CONCENTRATE_BACK) undoes it — those Leylines ready again, the Focus they
// gave is taken back, and the player who passed last has the Action again.

/** Empty passes in a row that start the Concentrate phase: one by each player. */
export const PASSES_TO_CONCENTRATE = 2;

/**
 * Can this card Concentrate? A Leyline in the Leyline Row that prints the
 * Concentrate ability, of its owner's Nexus Lord's affinity — the basic
 * Leylines read "Activate only if your affinity is …" — or one that says it
 * works as any affinity (Leyline of Convergence). With no Lord to go by,
 * any Concentrate Leyline counts.
 */
export function canConcentrate(state: GameState, card: CardInstance): boolean {
  if (card.zone !== 'leylineRow' || !card.rulesText || !/\bconcentrate\b/i.test(card.rulesText)) return false;
  if (/any affinity/i.test(card.rulesText)) return true;
  const lord = Object.values(state.cards).find((c) => c.owner === card.owner && c.zone === 'nexusLord');
  if (!lord?.affinity) return true;
  return lord.affinity.toLowerCase() === card.affinity?.toLowerCase();
}

/**
 * Does this action leave a pass "empty"? Playing a card, exhausting
 * anything but a Leyline, and any other effect (damage, Focus spent on an
 * Edict, tokens, draws…) counts as doing something. Channeling (exhausting
 * Leylines, tracking Resonance), playing your Leyline — not an Action in
 * the rules — rearranging cards within a zone, chat, arrows and the setup
 * before turn 1 don't.
 */
export function quietAction(state: GameState, action: Action): boolean {
  switch (action.type) {
    case 'PASS_ACTION':
    case 'CHAT':
    case 'CREATE_ARROW':
    case 'REMOVE_ARROW':
    case 'PEEK':
    case 'READY_ALL':
    case 'SETUP_GAME':
    case 'CHOOSE_INITIATIVE':
    case 'MULLIGAN':
    case 'KEEP_HAND':
    case 'NEW_TURN':
    case 'SET_TURN':
    case 'CONCENTRATE_BACK':
    case 'RESOLVE_TRIGGER':
    // Closing your deck after looking through it shuffles it (ZoneOverlay).
    case 'SHUFFLE_DECK':
      return true;
    case 'ADJUST_PLAYER_COUNTER':
    case 'SET_PLAYER_COUNTER':
      return action.counter === 'resonance';
    case 'TAP_CARD':
      return state.cards[action.cardId]?.zone === 'leylineRow';
    case 'MOVE_CARD': {
      const card = state.cards[action.cardId];
      if (!card) return true;
      if (card.zone === action.toZone && card.owner === action.toOwner) return true;
      return card.zone === 'hand' && action.toZone === 'leylineRow';
    }
    default:
      return false;
  }
}
