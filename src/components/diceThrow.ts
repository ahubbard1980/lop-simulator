// Rolls that aren't ROLL_DICE log lines — the match's opening roll for the
// Initiative (MatchFlow.tsx), which is already decided in the game state —
// thrown onto the board by DiceFx the same way.

export interface DiceThrow {
  id: string;
  value: number;
  player: string;
}

const listeners = new Set<(rolls: DiceThrow[]) => void>();

/** Throws these already-decided dice onto the board (one per entry). */
export function throwDice(rolls: DiceThrow[]) {
  listeners.forEach((fn) => fn(rolls));
}

/** DiceFx's subscription; returns the unsubscribe. */
export function onDiceThrown(fn: (rolls: DiceThrow[]) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
