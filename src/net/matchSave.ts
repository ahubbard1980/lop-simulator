import type { GameState } from '../engine/types';

// The online match this browser is in, as it last stood, kept in the browser.
//
// Normally a refresh rebuilds a match by replaying its moves. After an update
// that changed the rules, replaying the old moves by the new ones could give a
// different board. The board itself is still good, though: this is it, and
// matchHandshake.ts carries the match on from it (carryOver).

const KEY = 'lop.match';

export interface SavedMatch {
  roomId: string;
  epoch: number;
  /** The ids of every move in it, so ones made since can be told apart. */
  actions: string[];
  state: GameState;
}

export function saveMatch(match: SavedMatch) {
  try {
    localStorage.setItem(KEY, JSON.stringify(match));
  } catch {
    /* no room, or not allowed: an update then needs the other player's copy */
  }
}

export function savedMatch(roomId: string, epoch: number): SavedMatch | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SavedMatch | null;
    return saved?.roomId === roomId && saved.epoch === epoch && Array.isArray(saved.actions) && saved.state?.players ? saved : null;
  } catch {
    return null;
  }
}
