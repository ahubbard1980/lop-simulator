import type { OnlineRules, PlayerId } from '../engine/types';
import { myRules } from '../engine/cardData';
import { supabase } from './supabaseClient';

// The match's side channel — a Realtime channel with no table behind it:
//
//  - Presence: each seated client announces itself (seat, rules),
//    so each side knows whether the opponent is connected right now and
//    whether they're running the same rules.
//  - Checkpoints: each client regularly broadcasts a fingerprint of its
//    confirmed board (engine/checksum.ts) tagged with where in the log it
//    is. The other side, at the same point, compares — a mismatch means the
//    two boards have drifted apart and gets rebuilt from the server
//    (matchHandshake.ts). A checkpoint from further ahead says "you've
//    missed something" and prompts an immediate catch-up rather than waiting
//    for the next poll.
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

export interface MatchSync {
  /** Send a checkpoint now (debounced) — after the confirmed board changes. */
  nudge: () => void;
  stop: () => void;
}

const ANNOUNCE_EVERY_MS = 10_000;
const NUDGE_DEBOUNCE_MS = 1200;

export function startMatchSync(opts: {
  roomId: string;
  seat: PlayerId;
  getCheckpoint: () => Omit<Checkpoint, 'seat' | keyof OnlineRules> | null;
  onPresence: (info: PresenceInfo) => void;
  onCheckpoint: (cp: Checkpoint) => void;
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
  let wasOnline = false;

  const announce = () => {
    if (!channel || !live) return;
    const cp = opts.getCheckpoint();
    if (!cp) return;
    const payload: Checkpoint = { ...cp, seat: opts.seat, ...myRules() };
    void channel.send({ type: 'broadcast', event: 'checkpoint', payload });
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
        if (cp && cp.seat === other) opts.onCheckpoint(cp);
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
          const delay = Math.min(1000 * 2 ** tries, 15_000);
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
  const timer = setInterval(announce, ANNOUNCE_EVERY_MS);
  const onOnline = () => {
    if (channel || stopped) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    tries = 0;
    connect();
  };
  window.addEventListener('online', onOnline);

  return {
    nudge: () => {
      if (nudgeTimer) clearTimeout(nudgeTimer);
      nudgeTimer = setTimeout(() => {
        nudgeTimer = null;
        announce();
      }, NUDGE_DEBOUNCE_MS);
    },
    stop: () => {
      stopped = true;
      clearInterval(timer);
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
