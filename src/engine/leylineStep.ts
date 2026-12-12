import type { CardInstance, GameState, PlayerId } from './types';

// The Leyline step, at the start of every turn (turn 1 included):
//
//   1. Untap — every card readies (NEW_TURN).
//   2. Draw — each player draws a card.
//   3. Leyline step — each player may play one Leyline from their hand into
//      their Leyline Row, or press Decline. The board greys out except the
//      Leylines in hand that can be played (Board / Hand / LeylineStepBanner).
//      Every player with a deck takes part, even with no Leyline in hand
//      (they Decline): skipping them would show the other player what
//      isn't in their hand. Goldfish's empty seat is done from the start.
//   4. Start-of-turn triggers line up (turnTriggers.ts), once both are done.
//
// The Action Phase waits for all of it: Pass is held until the step and the
// triggers are over.

export const SEATS: readonly PlayerId[] = ['p1', 'p2'];

export const isLeylineCard = (card: Pick<CardInstance, 'type'>): boolean => card.type === 'Leyline';

/** Does this player have a deck in this game (Goldfish's opponent doesn't)? */
export function isSeated(state: GameState, player: PlayerId): boolean {
  return Object.values(state.cards).some((c) => c.owner === player && c.type !== 'Token');
}

export function hasLeylineInHand(state: GameState, player: PlayerId): boolean {
  return Object.values(state.cards).some((c) => c.owner === player && c.zone === 'hand' && isLeylineCard(c));
}

/** Is this player still choosing a Leyline in the step? */
export function choosingLeyline(state: GameState, player: PlayerId): boolean {
  return !!state.leylineStep && !state.leylineStep.done.includes(player);
}

/** Can this card be played in the Leyline step right now? */
export function playableInLeylineStep(state: GameState, card: CardInstance): boolean {
  return card.zone === 'hand' && isLeylineCard(card) && choosingLeyline(state, card.owner);
}
