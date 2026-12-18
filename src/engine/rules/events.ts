import type { CardInstance, GameState, PlayerId, ZoneName } from '../types';

// What has happened, in order. Everything the game does writes an event here
// (emit), and triggered abilities look for the ones they care about
// (triggers.ts), so no effect has to know which cards are watching for it.
//
// Events wait in GameState.happened until nothing is partway through
// resolving: the triggers they set off go on the stack together, after it.

/** A card as it was when the event happened. */
export type Snap = CardInstance;

export type Happening =
  /** Came onto the field. `summoned`: a creature that was cast or conjured, not put there some other way. */
  | { e: 'enter'; card: Snap; player: PlayerId; summoned: boolean }
  | { e: 'leave'; card: Snap; player: PlayerId; to: ZoneName }
  | { e: 'die'; card: Snap; player: PlayerId }
  /** One declaration of attackers. */
  | { e: 'attack'; player: PlayerId; cards: string[] }
  | { e: 'combatEnd'; player: PlayerId }
  | { e: 'damage'; source?: Snap; by: PlayerId; target: Snap; n: number; combat: boolean }
  /** `total`: the turn's, with it. */
  | { e: 'life'; player: PlayerId; n: number; total: number }
  | { e: 'focus'; player: PlayerId; n: number }
  /** Focus paid as a cost; `total` is the turn's spending with it. */
  | { e: 'spend'; player: PlayerId; n: number; total: number }
  /** `nth`: which card of the turn it was. */
  | { e: 'draw'; player: PlayerId; nth: number }
  | { e: 'discard'; player: PlayerId; cards: Snap[] }
  | { e: 'learn'; player: PlayerId }
  | { e: 'siphon'; player: PlayerId }
  | { e: 'roll'; player: PlayerId; dice: number }
  | { e: 'cast'; player: PlayerId; card: Snap; chose: string[]; from?: ZoneName }
  /** An enemy's spell or ability chose these, as it went on the stack. */
  | { e: 'chose'; player: PlayerId; item: string; cards: string[] }
  | { e: 'edict'; player: PlayerId }
  /** Became exhausted. `by`: whose spell or ability did it, if one did. */
  | { e: 'exhaust'; card: Snap; by?: PlayerId }
  | { e: 'ready'; card: Snap }
  | { e: 'counter'; card: Snap; name: string; n: number; by: PlayerId }
  /** A Leyline played from the hand. */
  | { e: 'leyline'; player: PlayerId; card: Snap }
  /** A player's Intelligence or Leadership went up. */
  | { e: 'statUp'; player: PlayerId }
  /** Took an Action, the first of the turn by anyone or not. */
  | { e: 'acted'; player: PlayerId }
  | { e: 'turnStart' }
  | { e: 'turnEnd' };

export const snap = (card: CardInstance): Snap => ({ ...card, counters: { ...card.counters } });

export function emit(draft: GameState, what: Happening) {
  if (draft.scripted) return;
  (draft.happened ??= []).push(what);
}
