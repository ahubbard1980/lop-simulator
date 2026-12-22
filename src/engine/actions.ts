import type { CardType, PlayerId, ZoneName } from './types';
import type { Deck } from '../deck/types';

// Every game mutation is one of these Action objects, appended to a log.
// GameState = reduce(initialState, log). This makes undo/redo, the chat/log
// panel, and future multiplayer sync all fall out for free (see BUILD_SPEC.md).

interface BaseAction {
  id: string;
  timestamp: number;
  player: PlayerId;
  /** Dispatched automatically as part of another action (a card's "when
   * this is summoned" effect, the 2nd+ token of a batch) — undo/redo step
   * over these together with the action that caused them. */
  auto?: boolean;
}

export type Action = BaseAction &
  (
    | { type: 'MOVE_CARD'; cardId: string; toZone: ZoneName; toOwner: PlayerId; position?: { x: number; y: number }; toIndex?: number }
    | { type: 'TAP_CARD'; cardId: string; exhausted: boolean }
    | { type: 'FLIP_CARD'; cardId: string; faceDown?: boolean; isFlipped?: boolean }
    | { type: 'ADJUST_PLAYER_COUNTER'; targetPlayer: PlayerId; counter: 'health' | 'focus' | 'resonance'; delta: number }
    | { type: 'SET_PLAYER_COUNTER'; targetPlayer: PlayerId; counter: 'health' | 'focus' | 'resonance'; value: number }
    | { type: 'ADJUST_CARD_COUNTER'; cardId: string; counter: string; delta: number }
    | { type: 'SET_CARD_COUNTER'; cardId: string; counter: string; value: number }
    | { type: 'REVEAL_CARD'; cardId: string; toPlayer: PlayerId }
    | { type: 'ATTACH_CARD'; cardId: string; toCardId: string }
    | { type: 'DETACH_CARD'; cardId: string }
    | { type: 'DRAW'; targetPlayer: PlayerId; count: number }
    /** keepTop / keepBottom: cards just put on top or bottom of the deck
     * (while searching it) that stay there, in this order, top first, as
     * the rest is shuffled. */
    | { type: 'SHUFFLE_DECK'; targetPlayer: PlayerId; keepTop?: string[]; keepBottom?: string[] }
    | { type: 'MILL'; targetPlayer: PlayerId; count: number }
    | { type: 'CREATE_TOKEN'; targetPlayer: PlayerId; name: string; cardType: CardType; power?: number; toughness?: number; zone: ZoneName; position?: { x: number; y: number }; affinity?: string; imageUrl?: string; rulesText?: string; ready?: boolean }
    | { type: 'SET_TURN'; turn: number }
    // `from`: who held the Action when this was pressed. Optional so logs
    // recorded before it existed still replay; when present, a press that
    // has gone stale (the other player passed first) does nothing.
    | { type: 'PASS_ACTION'; from?: PlayerId }
    /** "I can still act": the board shows this player as out of actions
     * (engine/options.ts) and they aren't. Holds for the rest of the turn. */
    | { type: 'STILL_ACTING'; turn?: number }
    | { type: 'CHAT'; text: string }
    // Leave the Concentrate phase back to the Action Phase (concentrate.ts).
    /** `phase`: the Concentrate phase it backs out of (ConcentrateState.id) — a
     * late press that lands after that phase ended does nothing. */
    | { type: 'CONCENTRATE_BACK'; phase?: string }
    /** A start-of-turn trigger has been dealt with: click it off the queue.
     * `turn`: the turn it was shown in — a late click lands on nothing. */
    | { type: 'RESOLVE_TRIGGER'; cardId: string; turn?: number }
    // Cards (engine/rules). Cast one from the hand or the Dustrealm, aimed at
    // whatever it was dropped on; use an ability printed on one.
    | { type: 'CAST'; cardId: string; toCardId?: string; position?: { x: number; y: number }; way?: 'hand' | 'intervene' | 'reassemble' | 'consecrate' }
    | { type: 'ACTIVATE'; cardId: string; key: string; toCardId?: string }
    // Combat (engine/rules/combat.ts): the attackers all at once, each with
    // the creature it hunts if it hunts one; then the blockers.
    | { type: 'DECLARE_ATTACKERS'; attacks: { cardId: string; prey?: string }[] }
    | { type: 'DECLARE_BLOCKERS'; blocks: { cardId: string; attacker: string }[] }
    // Nexus Lord abilities (engine/pending.ts). Use one of your Lord's, with
    // what you chose for it.
    | { type: 'LORD_ABILITY'; cardId: string; ability: string; picks?: string[][] }
    /** The other player's answer to one: let it resolve (`letAll`: and the
     * rest of this turn's), start a response, or it was countered. */
    | { type: 'ANSWER_ABILITY'; item: string; answer: 'ok' | 'respond' | 'countered'; letAll?: boolean }
    /** Take your own back before it's answered, cost and all. */
    | { type: 'TAKE_BACK'; item: string }
    /** Make the choice a pending ability is waiting for. `option`: the button
     * pressed, when it's a question (0 always declines). */
    | { type: 'CHOOSE'; item: string; picks?: string[][]; option?: number }
    /** Learn N: look at the top N cards, and put any of them on the bottom. */
    | { type: 'LEARN'; count: number }
    /** Siphon N Focus from the other player. */
    | { type: 'SIPHON'; count: number }
    | { type: 'SETUP_GAME'; mode: 'goldfish' | 'hotseat'; seed: number }
    | { type: 'READY_ALL' }
    // No targetPlayer — Initiative (and the Action that resets with it)
    // always just alternates from whatever the reducer's own current state
    // is, computed at the point the action replays. Trusting a client to
    // compute and send the next holder was the bug: a client relaying a
    // stale local read of `initiative` (e.g. from a momentarily-dropped
    // realtime subscription) could push the *wrong* player into what
    // becomes authoritative state for both sides.
    //
    // `fromTurn` isn't that: it's only the turn this press means to end, so
    // two presses for the same turn (both players, at once) advance it once.
    | { type: 'NEW_TURN'; fromTurn?: number }
    /** Pass on playing a Leyline in the start-of-turn Leyline step (leylineStep.ts).
     * `turn`: the turn it's for, so a late press lands on nothing. */
    | { type: 'DECLINE_LEYLINE'; turn?: number }
    | { type: 'MOVE_TO_DECK'; cardId: string; position: 'top' | 'bottom' | 'shuffle' }
    | { type: 'PEEK'; targetPlayer: PlayerId; count: number }
    | { type: 'ROLL_DICE'; sides: number }
    | { type: 'CREATE_ARROW'; fromCardId: string; toCardId: string }
    | { type: 'REMOVE_ARROW'; arrowId: string }
    // The opening-hand mulligan: put `cardIds` (from the player's own hand)
    // on the bottom of their deck in that order, draw that many, and finish
    // their mulligan. KEEP_HAND finishes it keeping every card.
    | { type: 'MULLIGAN'; cardIds: string[] }
    | { type: 'KEEP_HAND' }
    // Show your whole hand to the other player: every card in it stays face
    // up to them while it's in the hand, and they get the revealed-hand
    // window (GameState.handReveal) to pick one for you to discard.
    | { type: 'REVEAL_HAND' }
    // Close that window — discarding `discardCardId` (still in the
    // revealer's hand) to its owner's Dustrealm, or nothing.
    // `revealId` is the reveal it answers: one that has since ended (and
    // maybe been replaced by a new one) is left alone.
    | { type: 'END_REVEAL'; revealId?: string; discardCardId?: string }
    // Turn your revealed hand cards back to hidden.
    | { type: 'CONCEAL_HAND' }
    // The match (engine/match.ts). The player who chooses this game's
    // Initiative names who acts first on turn 1.
    | { type: 'CHOOSE_INITIATIVE'; first: PlayerId }
    // Concede the current game: the other player wins it.
    | { type: 'CONCEDE' }
    // Online: the other player has been gone long enough (components/NetStatus.tsx
    // says when); the match is this player's.
    | { type: 'CLAIM_WIN' }
    // Between games: the deck (main deck and sideboard) this player takes
    // into the next game.
    | { type: 'SUBMIT_DECK'; deck: Deck }
  );

// Plain Omit<Action, ...> collapses the discriminated union to its common
// keys only; distribute over each member so per-variant fields survive.
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
export type ActionInput = DistributiveOmit<Action, 'id' | 'timestamp'>;
