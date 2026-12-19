import type { Blow, GameState } from '../types';

// How the board stood around each step of combat damage, for the screen.
//
// One move can run a whole combat: Swiftstrike damage, whatever that set off,
// then everyone else's. The state it ends in only says how it all came out, so
// drive() (flow.ts) notes the states it went through here, beside the game
// rather than in it: nothing in the rules reads this, and it isn't part of what
// two players' games are compared by.

export interface BlowStep {
  /** As the damage was dealt: what was set off before it has resolved. */
  before: GameState;
  /** Right after: dealt, and nothing it set off has resolved yet. */
  after: GameState;
}

const steps = new WeakMap<Blow, BlowStep>();

export function noteBlow(before: GameState, after: GameState) {
  const blow = after.blows?.at(-1);
  if (blow && after.blows !== before.blows && !steps.has(blow)) steps.set(blow, { before, after });
}

/** The damage steps dealt between two states, each with how the board stood around it. */
export function freshBlows(prev: GameState | null, now: GameState): ({ blow: Blow } & BlowStep)[] {
  if (!now.blows?.length || now.blows === prev?.blows) return [];
  const seen = new Set(prev?.blows?.map((b) => b.id));
  return now.blows.filter((b) => !seen.has(b.id) && b.hits.length).map((blow) => ({ blow, ...(steps.get(blow) ?? { before: prev ?? now, after: now }) }));
}
