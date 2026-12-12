import type { Action } from './actions';
import type { CardInstance, GameState } from './types';
import { gameDecided } from './match';

// The Action Phase and the Concentrate phase after it.
//
// Taking an action hands the Action to the other player on its own (see
// autoPasses) — Back Up (BACK_UP) takes it back, for a move that needs
// undoing, and the player then passes by hand. Passing without having done
// anything (an "empty" pass — see quietAction) passes for the rest of the
// turn: the other player keeps the Action, acting as much as they like with
// no auto-pass, until they pass too. That begins Concentrate: every card
// greys out except the Leylines each player can Concentrate with, and
// exhausting one of those gives its owner 1 Focus on its own (reducer.ts,
// TAP_CARD). New Turn ends the phase once both players have pressed it;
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
  if (card.zone !== 'leylineRow' || !card.rulesText || !/\bconcentrate\b/i.test(card.rulesText)) return false;
  if (/any affinity/i.test(card.rulesText)) return true;
  const lord = Object.values(state.cards).find((c) => c.owner === card.owner && c.zone === 'nexusLord');
  if (!lord?.affinity) return true;
  return lord.affinity.toLowerCase() === card.affinity?.toLowerCase();
}

/**
 * Does this action leave a pass "empty"? Playing a card, exhausting
 * anything but a Leyline, and any other effect (damage to a card, Focus
 * spent on an Edict, tokens, draws…) counts as doing something. Channeling
 * (exhausting Leylines, tracking Resonance), playing your Leyline — not an
 * Action in the rules — keeping your life total, clearing a resolved Chant
 * from the stack to the Dustrealm, rearranging cards within a zone, chat,
 * arrows and the setup before turn 1 don't.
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
    case 'BACK_UP':
    // Closing your deck after looking through it shuffles it (ZoneOverlay).
    case 'SHUFFLE_DECK':
      return true;
    case 'ADJUST_PLAYER_COUNTER':
    case 'SET_PLAYER_COUNTER':
      // Life totals follow from what was done (damage, life paid); changing
      // one is never a move of its own, so it doesn't pass the Action.
      return action.counter === 'resonance' || action.counter === 'health';
    case 'TAP_CARD':
      // Readying something is putting it right, not an action.
      return !action.exhausted || state.cards[action.cardId]?.zone === 'leylineRow';
    case 'MOVE_CARD': {
      const card = state.cards[action.cardId];
      if (!card) return true;
      if (card.zone === action.toZone && card.owner === action.toOwner) return true;
      // Clearing a resolved Chant off the stack is tidying up after it.
      if (card.zone === 'chants' && action.toZone === 'dustrealm') return true;
      return card.zone === 'hand' && action.toZone === 'leylineRow';
    }
    default:
      return false;
  }
}

/** Things that aren't a move in the game, even though they aren't quiet: they never pass the Action. */
const NEVER_PASSES = new Set<Action['type']>([
  'CONCEDE',
  'SUBMIT_DECK',
  'REVEAL_HAND',
  'END_REVEAL',
  'CONCEAL_HAND',
  'REVEAL_CARD',
  'ROLL_DICE',
  'FLIP_CARD',
  'DETACH_CARD',
  'SET_CARD_COUNTER',
]);

/**
 * Does this action hand the Action to the other player on its own? When the
 * player holding it does something that isn't quiet, in the Action Phase of
 * a two-player game — unless the other player has already passed for the
 * turn (then this one acts freely until they pass), or this player backed up
 * out of an auto-pass this turn (they pass by hand). Only the first action
 * passes: what follows it — resolving its effects, the opponent answering —
 * is done by a player who no longer holds the Action.
 */
export function autoPasses(state: GameState, action: Action): boolean {
  if (action.auto || state.mode === 'goldfish' || NEVER_PASSES.has(action.type)) return false;
  if (action.player !== state.actionHolder || state.passedOut || state.holdAction === action.player) return false;
  if (state.concentrate || state.turnTriggers?.length) return false;
  if (Object.values(state.players).some((p) => p.mulligan === 'pending')) return false;
  if (state.match && (!state.match.first || gameDecided(state.match))) return false;
  return !quietAction(state, action);
}
