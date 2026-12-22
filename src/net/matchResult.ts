import { matchWinner } from '../engine/match';
import type { GameState } from '../engine/types';
import { supabase } from './supabaseClient';

// How a match ended, kept after its moves are cleared away (supabase/scale.sql):
// who played, their Lords and decks, and who won each game. Both players'
// clients report it; the database keeps one record, marked once the two agree.

const sent = new Set<string>();

export function recordResult(roomId: string, epoch: number, state: GameState | null) {
  const match = state?.match;
  const winner = match && matchWinner(match);
  if (!supabase || !state || !match || !winner) return;
  const key = `${roomId}:${epoch}`;
  if (sent.has(key)) return;
  sent.add(key);
  const lord = (p: 'p1' | 'p2') => Object.values(state.cards).find((c) => c.owner === p && c.zone === 'nexusLord')?.name ?? null;
  const result = { winner, games: match.winners, left: match.left ?? null, turns: state.turn, lords: { p1: lord('p1'), p2: lord('p2') } };
  void supabase.rpc('record_result', { p_room: roomId, p_epoch: epoch, p_result: result }).then(({ error }) => {
    // Not set up yet, or no connection just now: the next refresh of a finished match reports it again.
    if (error && error.code !== 'PGRST202') sent.delete(key);
  });
}
