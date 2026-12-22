import type { PlayerId } from '../engine/types';
import type { LinkState, RoomActionRow } from './roomActions';
import { supabase } from './supabaseClient';

// What the server tells this player about their room, as it happens, on one
// channel: the opponent's moves, and that the room itself changed (a guest
// joined, a game started or restarted).
//
// The database sends them itself (Supabase's Broadcast from the database, set
// up by supabase/scale.sql) to `game:<room>:<seat>`, a private channel only
// the player in that seat can listen to and nobody can send on. My own moves
// aren't sent back to me: saving them already says they're in (roomActions.ts's
// outbox). Before that's been set up, or if the private channel can't be had,
// it watches the tables instead (Postgres Changes), which does the same job
// but costs the server far more per listener.
//
// Nothing here is relied on to arrive: what's missed while the channel is down,
// or lost on the way, is found by roomActions.ts's inbox.

export interface RoomFeed {
  /** Start over now, rather than at the next retry: back online, or signed in again. */
  retry: () => void;
  isLive: () => boolean;
  stop: () => void;
}

const MAX_RETRY_MS = 30_000;

/**
 * How long to wait before trying again: longer each time, and never quite the
 * same for two players. After an outage everyone comes back at once, and
 * thousands retrying in step would knock the server straight over again.
 */
export const backoff = (tries: number, firstMs = 1000, maxMs = MAX_RETRY_MS) => Math.min(firstMs * 2 ** tries, maxMs) * (0.5 + Math.random());

export function openRoomFeed(opts: {
  roomId: string;
  seat: PlayerId;
  onMoves: (rows: RoomActionRow[]) => void;
  /** The room changed, or moves came that were too big to send: look for yourself. */
  onRoom: () => void;
  onLink: (link: LinkState) => void;
  /** Listening, from now: whatever happened before this has to be fetched. */
  onReady: () => void;
}): RoomFeed {
  if (!supabase) throw new Error('Online multiplayer is not configured for this build.');
  const db = supabase;
  const { roomId, seat } = opts;
  let stopped = false;
  let channel: ReturnType<typeof db.channel> | null = null;
  let live = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  /** The private channel was refused: it isn't set up (or isn't this player's). */
  let refused = false;

  const fail = (ch: NonNullable<typeof channel>, error?: Error) => {
    if (/unauthori[sz]ed|permission/i.test(error?.message ?? '')) refused = true;
    live = false;
    channel = null;
    opts.onLink('down');
    void db.removeChannel(ch);
    if (timer || stopped) return;
    // Refused outright: straight to the other way. Otherwise the connection itself is the trouble.
    const delay = refused && tries === 0 ? 0 : backoff(tries);
    tries += 1;
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, delay);
  };

  const connect = async () => {
    const mine = ++attempt;
    if (tries === 0) opts.onLink('connecting');
    // Every fourth try goes the other way too, in case it's the private channel that's the trouble.
    const byTables = refused || tries % 4 === 3;
    // The server checks who's asking when the channel is joined.
    await db.realtime.setAuth().catch(() => {});
    if (stopped || mine !== attempt) return;

    const ch = byTables ? db.channel(`room_actions:${roomId}`) : db.channel(`game:${roomId}:${seat}`, { config: { private: true } });
    if (byTables) {
      ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'room_actions', filter: `room_id=eq.${roomId}` }, (p) =>
        opts.onMoves([p.new as RoomActionRow]),
      ).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, () => opts.onRoom());
    } else {
      ch.on('broadcast', { event: 'moves' }, ({ payload }) => {
        const rows = (payload as { rows?: RoomActionRow[] } | undefined)?.rows;
        if (Array.isArray(rows)) opts.onMoves(rows);
        else opts.onRoom();
      }).on('broadcast', { event: 'room' }, () => opts.onRoom());
    }
    channel = ch;
    ch.subscribe((status, error) => {
      if (stopped || channel !== ch) return;
      if (status === 'SUBSCRIBED') {
        live = true;
        tries = 0;
        opts.onLink('live');
        opts.onReady();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        fail(ch, error);
      }
    });
  };

  const retry = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = null;
    tries = 0;
    refused = false;
    live = false;
    const old = channel;
    channel = null;
    if (old) void db.removeChannel(old);
    void connect();
  };
  const onOnline = () => {
    if (!live) retry();
  };
  window.addEventListener('online', onOnline);
  void connect();

  return {
    retry,
    isLive: () => live,
    stop: () => {
      stopped = true;
      window.removeEventListener('online', onOnline);
      if (timer) clearTimeout(timer);
      if (channel) void db.removeChannel(channel);
      channel = null;
    },
  };
}
