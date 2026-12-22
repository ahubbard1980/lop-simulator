import type { Action } from '../engine/actions';
import { reportError } from '../report';
import { supabase } from './supabaseClient';

export interface RoomActionRow {
  id: number;
  action: Action;
  game_epoch: number;
}

function requireSupabase() {
  if (!supabase) throw new Error('Online multiplayer is not configured for this build.');
  return supabase;
}

const PAGE = 1000; // PostgREST's default max-rows: anything longer comes back in pages

/** Every row of one game (one epoch) of a room, in server order — paged, so a long game comes back whole. */
export async function fetchEpochRows(roomId: string, epoch: number, ids?: number[]): Promise<RoomActionRow[]> {
  const db = requireSupabase();
  const out: RoomActionRow[] = [];
  if (ids) {
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await db
        .from('room_actions')
        .select('id, action, game_epoch')
        .eq('room_id', roomId)
        .eq('game_epoch', epoch)
        .in('id', ids.slice(i, i + 200));
      if (error) throw new Error(error.message);
      out.push(...(data as RoomActionRow[]));
    }
    return out.sort((a, b) => a.id - b.id);
  }
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('room_actions')
      .select('id, action, game_epoch')
      .eq('room_id', roomId)
      .eq('game_epoch', epoch)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data as RoomActionRow[]));
    if (!data || data.length < PAGE) return out;
  }
}

/** Just the row ids of one game — the cheap half of a gap check. */
async function fetchEpochIds(roomId: string, epoch: number): Promise<number[]> {
  const db = requireSupabase();
  const out: number[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('room_actions')
      .select('id')
      .eq('room_id', roomId)
      .eq('game_epoch', epoch)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data as { id: number }[]).map((r) => r.id));
    if (!data || data.length < PAGE) return out;
  }
}

// ---------------------------------------------------------------------------
// Outbox: my moves, on their way to the server.
//
// Moves go out strictly in the order they were made, a batch at a time (rows
// of one INSERT take ascending ids in order). The previous fire-and-forget,
// retry-each-on-its-own approach let a later move overtake a failed earlier
// one, so the server — and with it the opponent — recorded them in a
// different order than they happened on my screen.
//
// Transient failures (network, timeouts, a token mid-refresh) retry forever
// with backoff; a request that hangs is abandoned after REQUEST_TIMEOUT_MS
// and retried. If the abandoned one did land after all, the action is in the
// table twice — harmless: both clients keep only its earliest row (see
// engine/store.ts's mergeRows). Failures that can't succeed by retrying (the
// server refusing the row) are handed back through onRejected so the move
// can be taken off my board instead of showing there forever while the
// opponent never sees it.
// ---------------------------------------------------------------------------

const RETRY_MS = [400, 800, 1600, 3200, 6000]; // caps out, then repeats at 6s
const REQUEST_TIMEOUT_MS = 10_000;
const BATCH = 25;
// Row-level-security refusal, missing room (deleted), malformed row, missing
// column (an unmigrated database) — retrying won't change the answer.
const PERMANENT_CODES = new Set(['42501', '23503', '23502', '22P02', '42703', 'PGRST204']);

export interface OutboxStatus {
  /** Moves not yet confirmed written. */
  queued: number;
  /** The last attempt failed and a retry is scheduled. */
  failing: boolean;
  lastError: string | null;
}

export interface Outbox {
  send: (action: Action) => void;
  /** Skip the backoff wait — e.g. the browser just came back online. */
  retryNow: () => void;
  queued: () => number;
  stop: () => void;
}

export function createOutbox(opts: {
  roomId: string;
  getEpoch: () => number;
  onStatus: (status: OutboxStatus) => void;
  onRejected: (actionIds: string[], message: string) => void;
}): Outbox {
  const db = requireSupabase();
  type Item = { action: Action; epoch: number };
  let queue: Item[] = [];
  let inFlight = 0; // token of the request in flight, 0 when idle
  let token = 0;
  let attempt = 0;
  let oneAtATime = false; // after a refused batch: find which row it was
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastError: string | null = null;
  let stopped = false;

  const report = () => opts.onStatus({ queued: queue.length, failing: attempt > 0, lastError });

  const pump = () => {
    if (stopped || inFlight || timer) return;
    // A restart moved the room on to a new game: moves still waiting for the
    // old one belong to a board that no longer exists.
    const epoch = opts.getEpoch();
    queue = queue.filter((i) => i.epoch >= epoch);
    if (queue.length === 0) {
      attempt = 0;
      lastError = null;
      report();
      return;
    }
    const batch = queue.slice(0, oneAtATime ? 1 : BATCH);
    const mine = ++token;
    inFlight = mine;
    report();

    const settle = (error: { message: string; code?: string } | null) => {
      if (inFlight !== mine || stopped) return; // timed out already, or torn down
      inFlight = 0;
      if (!error) {
        queue.splice(0, batch.length);
        attempt = 0;
        lastError = null;
        pump();
        return;
      }
      lastError = error.message;
      if (error.code && PERMANENT_CODES.has(error.code)) {
        if (batch.length > 1) {
          oneAtATime = true; // retry singly to find the row that's refused
          pump();
          return;
        }
        queue.shift();
        oneAtATime = false; // found it — the rest can go in batches again
        opts.onRejected([batch[0].action.id], error.message);
        pump();
        return;
      }
      const delay = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
      attempt += 1;
      report();
      timer = setTimeout(() => {
        timer = null;
        pump();
      }, delay);
    };

    const watchdog = setTimeout(() => settle({ message: 'Timed out sending a move' }), REQUEST_TIMEOUT_MS);
    db.from('room_actions')
      .insert(batch.map((i) => ({ room_id: opts.roomId, action: i.action, game_epoch: i.epoch })))
      .then(
        ({ error }) => {
          clearTimeout(watchdog);
          settle(error ? { message: error.message, code: error.code } : null);
        },
        (err: unknown) => {
          clearTimeout(watchdog);
          settle({ message: err instanceof Error ? err.message : 'Network error' });
        },
      );
  };

  return {
    send: (action) => {
      queue.push({ action, epoch: opts.getEpoch() });
      pump();
    },
    retryNow: () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      pump();
    },
    queued: () => queue.length,
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

// ---------------------------------------------------------------------------
// Inbox: every row of the current game, exactly once.
//
// Live INSERT events are passed on as they arrive (engine/store.ts puts them
// in server order, whatever order that is). On their own they're not enough:
// the realtime channel can drop (Wi-Fi blip, a throttled background tab) and
// rows can commit out of id order (two players' inserts racing), so "fetch
// everything after the last id I saw" can step over a row for good. Instead a
// reconcile compares the server's list of row ids for this game against the
// ones already seen and fetches whatever's missing — on (re)subscribe, on the
// tab or the network coming back, on a new game, and every few seconds while
// the tab is visible. It's one small query when nothing's missing.
//
// `getEpoch` is read fresh each time: one subscription spans any number of
// in-place restarts (rooms.ts's restartRoom). Rows of an older game are
// ignored; rows of a newer one that beat the room-row update here are held
// until the epoch catches up, rather than dropped.
// ---------------------------------------------------------------------------

export type LinkState = 'connecting' | 'live' | 'down';

export interface Inbox {
  /** Fetch anything missing now (call after an epoch change, a reconnect, a nudge from the opponent). */
  reconcile: () => void;
  /** Note rows delivered some other way (a full resync) so they aren't fetched again. */
  markSeen: (ids: number[]) => void;
  stop: () => void;
}

const RECONCILE_EVERY_MS = 8000;

export function subscribeRoomActions(opts: {
  roomId: string;
  getEpoch: () => number;
  onRows: (rows: RoomActionRow[]) => void;
  onLink: (link: LinkState) => void;
  /** After a reconcile of `epoch` finds nothing missing: this client has the whole game so far. */
  onCaughtUp: (epoch: number) => void;
}): Inbox {
  const db = requireSupabase();
  const { roomId, getEpoch } = opts;
  let stopped = false;
  let channel: ReturnType<typeof db.channel> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let reconciling = false;
  let again = false;
  let seenEpoch = -1;
  const seen = new Set<number>();
  const ahead = new Map<number, RoomActionRow>(); // rows of a game this client hasn't switched to yet

  /** Switch bookkeeping over to the current epoch if it moved, releasing rows held for it. */
  const syncEpoch = () => {
    const epoch = getEpoch();
    if (epoch === seenEpoch) return;
    seenEpoch = epoch;
    seen.clear();
    const due = [...ahead.values()].filter((r) => r.game_epoch === epoch);
    [...ahead.keys()].forEach((id) => {
      if ((ahead.get(id)?.game_epoch ?? 0) <= epoch) ahead.delete(id);
    });
    if (due.length) accept(due);
  };

  const accept = (rows: RoomActionRow[]) => {
    syncEpoch();
    const fresh = rows.filter((r) => {
      if (r.game_epoch > seenEpoch) {
        ahead.set(r.id, r);
        return false;
      }
      return r.game_epoch === seenEpoch && !seen.has(r.id);
    });
    if (fresh.length === 0) return;
    // Seen only once they're taken in: if that fails, the next check brings them again.
    try {
      opts.onRows(fresh.sort((a, b) => a.id - b.id));
    } catch (error) {
      reportError('moves arriving', error);
      return;
    }
    fresh.forEach((r) => seen.add(r.id));
  };

  const reconcile = () => {
    if (stopped) return;
    if (reconciling) {
      again = true;
      return;
    }
    reconciling = true;
    syncEpoch();
    const epoch = seenEpoch;
    const work = async () => {
      if (seen.size === 0) return fetchEpochRows(roomId, epoch);
      const ids = await fetchEpochIds(roomId, epoch);
      const missing = ids.filter((id) => !seen.has(id));
      return missing.length ? fetchEpochRows(roomId, epoch, missing) : [];
    };
    work().then(
      (rows) => {
        reconciling = false;
        if (stopped) return;
        accept(rows);
        if (getEpoch() === epoch) opts.onCaughtUp(epoch);
        if (again) {
          again = false;
          reconcile();
        }
      },
      () => {
        reconciling = false;
        if (stopped) return;
        again = false;
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          reconcile();
        }, 2000);
      },
    );
  };

  const connect = () => {
    opts.onLink(reconnectTries === 0 ? 'connecting' : 'down');
    const ch = db
      .channel(`room_actions:${roomId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'room_actions', filter: `room_id=eq.${roomId}` }, (payload) =>
        // Realtime filters on one column only — accept() sorts out the epoch.
        accept([payload.new as RoomActionRow]),
      )
      .subscribe((status) => {
        if (stopped || channel !== ch) return;
        if (status === 'SUBSCRIBED') {
          reconnectTries = 0;
          opts.onLink('live');
          reconcile(); // whatever happened while not listening
          return;
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          opts.onLink('down');
          channel = null;
          void db.removeChannel(ch);
          scheduleReconnect();
        }
      });
    channel = ch;
  };

  const scheduleReconnect = () => {
    if (reconnectTimer || stopped) return;
    const delay = Math.min(1000 * 2 ** reconnectTries, 10_000);
    reconnectTries += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopped) connect();
    }, delay);
  };

  connect();

  // Some browsers suspend a background tab's sockets without the channel
  // ever reporting an error — it comes back "SUBSCRIBED" having missed
  // things. Check on return, and regularly while visible.
  const onVisible = () => {
    if (document.visibilityState === 'visible') reconcile();
  };
  const onOnline = () => {
    if (!channel) {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      reconnectTries = 0;
      connect();
    }
    reconcile();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  const poll = setInterval(() => {
    if (document.visibilityState === 'visible') reconcile();
  }, RECONCILE_EVERY_MS);

  return {
    reconcile,
    markSeen: (ids) => {
      syncEpoch();
      ids.forEach((id) => seen.add(id));
    },
    stop: () => {
      stopped = true;
      clearInterval(poll);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (retryTimer) clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      if (channel) void db.removeChannel(channel);
      channel = null;
    },
  };
}
