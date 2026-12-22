import type { GameState } from './types';

// A short fingerprint of a game state, for the two clients of an online match
// to compare (src/net/matchSync.ts): with the same initial state and the same
// confirmed actions, both must arrive at the same board, so differing
// fingerprints at the same point in the log mean something went wrong and the
// board is rebuilt from the server.
//
// Keys are sorted so the fingerprint doesn't depend on property order (the
// initial state round-trips through Postgres jsonb, which reorders keys).
// Fields set to undefined are skipped, as JSON drops them.

function canon(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
    .join(',')}}`;
}

/** FNV-1a, 32-bit — plenty to tell two boards apart; this isn't security. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Tokens an ability conjures are made by each client from its own copy of the
// cards, and a newer picture of one isn't a different game. (Its wording is:
// the rules read a token's abilities off it.)
function withoutPrint(cards: GameState['cards']): GameState['cards'] {
  return Object.fromEntries(Object.entries(cards).map(([id, c]) => [id, c.type === 'Token' ? { ...c, imageUrl: undefined } : c]));
}

export function stateChecksum(state: GameState): string {
  const { log, ...all } = state;
  const rest = { ...all, cards: withoutPrint(state.cards) };
  // The log's wording is deterministic (ids and times come from the actions),
  // but only its text matters for "same game".
  return fnv1a(canon(rest) + '\n' + log.map((e) => e.message).join('\n'));
}
