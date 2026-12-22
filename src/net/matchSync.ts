import type { OnlineRules, PlayerId } from '../engine/types';
import { myRules } from '../engine/cardData';
import { backoff } from './roomFeed';
import { supabase } from './supabaseClient';

// The match's side channel — a Realtime channel with no table behind it:
//
//  - Presence: each seated client announces itself (seat, rules),
//    so each side knows whether the opponent is connected right now and
//    whether they're running the same rules.
//  - Checkpoints: a fingerprint of a client's confirmed board
//    (engine/checksum.ts) tagged with where in the log it is. The other side,
//    at the same point, compares — a mismatch means the two boards have
//    drifted apart and gets rebuilt from the server (matchHandshake.ts). A
//    checkpoint from further ahead says "you've missed something" and prompts
//    an immediate catch-up rather than waiting for the next check.
//
// A checkpoint is sent in the pause after a few moves, never while nothing has
// happened, and one is enough for both: whoever hears the other's and agrees
// doesn't send their own. (Every message counts, with thousands of matches.)
//
// Everything that keeps the game correct lives in the room_actions log;
// this channel only speeds things up and makes problems visible. If it can't
// connect at all, the match still plays — the opponent's status just shows
// as unknown.

export interface Checkpoint extends OnlineRules {
  seat: PlayerId;
  epoch: number;
  /** Server id of the last confirmed action, 0 for none. */
  seq: number;
  /** Confirmed actions applied. */
  count: number;
  /** Sum of their server ids (mod 2^31−1) — with `count`, tells whether two clients hold the same set of rows. */
  sum: number;
  hash: string;
}

export interface PresenceInfo {
  /** Null: this side's own connection is down, so there's no telling. */
  opponentOnline: boolean | null;
  /** The rules the opponent's copy of the app plays by, once they've announced them. */
  opponentRules: OnlineRules | null;
}

/** How a checkpoint of the opponent's compares with this board. */
export type Verdict = 'same' | 'differs' | 'they are behind' | 'unknown';

export interface MatchSync {
  /** The confirmed board changed: a checkpoint in a while. `soon`: something's off, so without the wait. */
  nudge: (soon?: boolean) => void;
  stop: () => void;
}

/** How long a pause in the moves a checkpoint waits for: one player's a little longer, so the other's usually does for both. */
const PAUSE_MS: Record<PlayerId, number> = { p1: 4000, p2: 7000 };
/** The longest it waits for one, and the shortest time between two. */
const AT_MOST_MS = 30_000;
const GAP_MS = 25_000;
const SOON_MS = 1500;

export function startMatchSync(opts: {
  roomId: string;
  seat: PlayerId;
  getCheckpoint: () => Omit<Checkpoint, 'seat' | keyof OnlineRules> | null;
  onPresence: (info: PresenceInfo) => void;
  onCheckpoint: (cp: Checkpoint) => Verdict;
  /** The opponent (re)appeared — a good moment for both sides to catch up. */
  onOpponentJoined: () => void;
}): MatchSync {
  if (!supabase) return { nudge: () => {}, stop: () => {} };
  const db = supabase;
  const other: PlayerId = opts.seat === 'p1' ? 'p2' : 'p1';
  let stopped = false;
  let channel: ReturnType<typeof db.channel> | null = null;
  let live = false;
  let tries = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  /** When this board last changed without either side having checked it since; 0 if it's been checked. */
  let uncheckedSince = 0;
  let sentAt = -Infinity;
  let wasOnline = false;

  const announce = () => {
    if (!channel || !live) return;
    const cp = opts.getCheckpoint();
    if (!cp) return;
    const payload: Checkpoint = { ...cp, seat: opts.seat, ...myRules() };
    void channel.send({ type: 'broadcast', event: 'checkpoint', payload });
    sentAt = Date.now();
    settled();
  };

  const settled = () => {
    uncheckedSince = 0;
    if (nudgeTimer) clearTimeout(nudgeTimer);
    nudgeTimer = null;
  };

  const nudge = (soon = false) => {
    const now = Date.now();
    uncheckedSince ||= now;
    const pause = Math.min(PAUSE_MS[opts.seat], Math.max(0, uncheckedSince + AT_MOST_MS - now));
    const delay = soon ? SOON_MS : Math.max(pause, sentAt + GAP_MS - now);
    if (nudgeTimer) clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(announce, delay);
  };

  const readPresence = (ch: NonNullable<typeof channel>) => {
    const state = ch.presenceState<{ seat: PlayerId } & OnlineRules>();
    const theirs = state[other]?.[0];
    const online = Boolean(theirs);
    opts.onPresence({ opponentOnline: online, opponentRules: theirs ? { protocol: theirs.protocol, cards: theirs.cards } : null });
    if (online && !wasOnline) {
      opts.onOpponentJoined();
      announce();
    }
    wasOnline = online;
  };

  const connect = () => {
    const ch = db.channel(`match:${opts.roomId}`, { config: { presence: { key: opts.seat }, broadcast: { self: false } } });
    ch.on('presence', { event: 'sync' }, () => readPresence(ch))
      .on('broadcast', { event: 'checkpoint' }, ({ payload }) => {
        const cp = payload as Checkpoint;
        if (!cp || cp.seat !== other) return;
        const verdict = opts.onCheckpoint(cp);
        if (verdict === 'same') settled();
        // Boards that differ: they need mine to see it too. Behind: usually just
        // my latest move on its way to them, but if it isn't, mine tells them.
        // Not straight back every time, or two that never agree would never stop.
        else if (verdict !== 'unknown' && Date.now() - sentAt > GAP_MS / 3) nudge(true);
      })
      .subscribe((status) => {
        if (stopped || channel !== ch) return;
        if (status === 'SUBSCRIBED') {
          live = true;
          tries = 0;
          void ch.track({ seat: opts.seat, ...myRules() });
          announce();
          return;
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          live = false;
          channel = null;
          wasOnline = false;
          opts.onPresence({ opponentOnline: null, opponentRules: null });
          void db.removeChannel(ch);
          if (reconnectTimer || stopped) return;
          const delay = backoff(tries);
          tries += 1;
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (!stopped) connect();
          }, delay);
        }
      });
    channel = ch;
  };

  connect();
  const onOnline = () => {
    if (channel || stopped) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    tries = 0;
    connect();
  };
  window.addEventListener('online', onOnline);

  return {
    nudge,
    stop: () => {
      stopped = true;
      if (nudgeTimer) clearTimeout(nudgeTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      window.removeEventListener('online', onOnline);
      if (channel) {
        void channel.untrack();
        void db.removeChannel(channel);
      }
      channel = null;
    },
  };
}
