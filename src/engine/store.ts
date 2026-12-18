import { create } from 'zustand';
import { etbFollowUps } from './cardEffects';
import { nanoid } from 'nanoid';
import type { Action, ActionInput } from './actions';
import { reduceLog } from './reducer';
import { buildInitialState } from './initialState';
import { startMatch } from './match';
import type { Affinity } from '../data/affinities';
import type { GameState } from './types';

/** One action as the server recorded it: `seq` is its room_actions row id — the match's single agreed order. */
export interface ConfirmedRow {
  seq: number;
  action: Action;
}

/**
 * The tutorial's hold on the board (src/tutorial): while one is set, every
 * move the player makes goes through it first and only happens if it
 * returns true, and undo, redo and restart do nothing. Never set outside
 * the tutorial.
 */
export type DispatchGate = (action: ActionInput) => boolean;
let gate: DispatchGate | null = null;
export function setDispatchGate(next: DispatchGate | null) {
  gate = next;
}

interface StoreState {
  baseState: GameState | null;
  log: Action[];
  /** Number of actions from `log` currently applied. Undo/redo just moves this. */
  pointer: number;
  state: GameState | null;

  // Networked-match fields — unused (stay at their defaults) for local
  // Goldfish, which keeps using log/pointer/undo/redo exactly as before.
  // See dispatch() for the branch.
  netMode: boolean;
  /**
   * Every action the server has recorded for this game, sorted by `seq`.
   * The board both players see is baseState + these, in this order — not
   * the order they happened to arrive in, which differs between the two
   * clients (and across a reconnect's catch-up).
   */
  confirmedLog: ConfirmedRow[];
  /** baseState + confirmedLog, kept so a new action at the end costs one reduce, not a replay of the whole game. */
  confirmedState: GameState | null;
  /** My own actions, applied optimistically ahead of confirmation so drag/drop doesn't wait on a round trip. */
  pendingActions: Action[];
  remoteSink: ((action: Action) => void) | null;
  /** Online, and this client can't play on: the other player, or the game, is on another version. */
  netBlocked: boolean;
  setNetBlocked: (blocked: boolean) => void;
  setRemoteSink: (sink: ((action: Action) => void) | null) => void;
  /** Merges rows from the server (live, or a catch-up batch). Idempotent; any arrival order. */
  applyConfirmedRows: (rows: ConfirmedRow[]) => void;
  /** Rebuilds the networked game from scratch — a fresh initial state and the server's full log — keeping my unsent actions on top. */
  resetNetGame: (base: GameState, rows: ConfirmedRow[]) => void;
  /** Takes back optimistic actions the server refused, so my board stops showing moves the opponent will never see. */
  dropPending: (actionIds: string[]) => void;
  /** For a client receiving a ready-made GameState (online match handshake, or a local goldfish game built from a real deck) rather than building one itself. */
  startGameFromState: (state: GameState, netMode: boolean) => void;

  startGame: (opts: { p1Name: string; p1Affinity: Affinity; p1LordName?: string }) => void;
  dispatch: (action: ActionInput) => void;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  restartSameDecks: () => void;
  leaveGame: () => void;
}

function recompute(base: GameState, log: Action[], pointer: number): GameState {
  return reduceLog(base, log.slice(0, pointer));
}

/**
 * The server's log after taking in `incoming`: one row per action (a retried
 * send can record the same action twice — both clients keep its earliest row,
 * so they agree on where it sits), sorted by seq. Null when nothing is new.
 */
function mergeRows(current: ConfirmedRow[], incoming: ConfirmedRow[]): ConfirmedRow[] | null {
  const byAction = new Map<string, ConfirmedRow>();
  current.forEach((r) => byAction.set(r.action.id, r));
  let changed = false;
  incoming.forEach((r) => {
    const known = byAction.get(r.action.id);
    if (!known || r.seq < known.seq) {
      byAction.set(r.action.id, r);
      changed = true;
    }
  });
  if (!changed) return null;
  return [...byAction.values()].sort((a, b) => a.seq - b.seq);
}

// Reset applied by every entry point that (re)establishes baseState/state,
// so a stale remoteSink/confirmedLog from a finished networked match can
// never leak into a subsequent local game (or vice versa).
const NET_RESET = {
  netMode: false,
  confirmedLog: [] as ConfirmedRow[],
  confirmedState: null as GameState | null,
  pendingActions: [] as Action[],
  remoteSink: null,
  netBlocked: false,
};

export const useGameStore = create<StoreState>((set, get) => ({
  baseState: null,
  log: [],
  pointer: 0,
  state: null,
  ...NET_RESET,
  setRemoteSink: (sink) => set({ remoteSink: sink }),
  setNetBlocked: (blocked) => set({ netBlocked: blocked }),

  startGame: (opts) => {
    // A random pool has no deck to sideboard from; the next game deals the same cards again.
    const base = startMatch(buildInitialState(opts), { p1: null, p2: null });
    set({ baseState: base, log: [], pointer: 0, state: base, ...NET_RESET });
  },

  startGameFromState: (state, netMode) => {
    set({ baseState: state, log: [], pointer: 0, state, ...NET_RESET, netMode, confirmedState: netMode ? state : null });
  },

  dispatch: (input) => {
    const { baseState, log, pointer, remoteSink, pendingActions, state } = get();
    if (!baseState) return;
    if (gate && !input.auto && !gate(input)) return;
    // Online with an opponent on another version: nothing is sent until both refresh.
    if (get().netBlocked && get().remoteSink) return;
    const action: Action = { ...input, id: nanoid(10), timestamp: Date.now() } as Action;

    if (remoteSink && state) {
      // Apply optimistically on top of what's showing so drag/drop and
      // clicks feel instant; the row's own INSERT event reconciles it into
      // confirmedLog via applyConfirmedRows once it round-trips.
      const next = reduceLog(state, [action]);
      set({ pendingActions: [...pendingActions, action], state: next });
      remoteSink(action);
      // A card's automatic "when this is summoned" effects — sent as their
      // own actions by this client only, so they happen once for both.
      etbFollowUps(state, next, action).forEach((a) => get().dispatch(a));
      return;
    }

    // Dispatching after an undo discards the redo branch (standard undo/redo semantics).
    const truncated = log.slice(0, pointer);
    const newLog = [...truncated, action];
    const newPointer = newLog.length;
    // What's showing is the log so far, so only the new action needs applying.
    const next = state ? reduceLog(state, [action]) : recompute(baseState, newLog, newPointer);
    set({ log: newLog, pointer: newPointer, state: next });
    if (state) etbFollowUps(state, next, action).forEach((a) => get().dispatch(a));
  },

  applyConfirmedRows: (rows) => {
    const { baseState, confirmedLog, confirmedState, pendingActions } = get();
    if (!baseState || !confirmedState || rows.length === 0) return;
    const merged = mergeRows(confirmedLog, rows);
    if (!merged) return;
    // Usually the new rows simply follow what's already applied; a row that
    // lands earlier in the order (late delivery, a catch-up filling a gap)
    // means replaying from the start so both clients end up identical.
    const appended = confirmedLog.every((r, i) => merged[i] === r);
    const nextConfirmed = appended
      ? reduceLog(confirmedState, merged.slice(confirmedLog.length).map((r) => r.action))
      : reduceLog(baseState, merged.map((r) => r.action));
    const confirmedIds = new Set(merged.map((r) => r.action.id));
    const nextPending = pendingActions.filter((a) => !confirmedIds.has(a.id));
    set({
      confirmedLog: merged,
      confirmedState: nextConfirmed,
      pendingActions: nextPending,
      state: reduceLog(nextConfirmed, nextPending),
    });
  },

  resetNetGame: (base, rows) => {
    // Rows that came in while the server's were being fetched are kept too.
    const merged = mergeRows(get().confirmedLog ?? [], rows) ?? get().confirmedLog ?? [];
    const confirmed = reduceLog(base, merged.map((r) => r.action));
    const confirmedIds = new Set(merged.map((r) => r.action.id));
    const pending = get().pendingActions.filter((a) => !confirmedIds.has(a.id));
    set({ baseState: base, confirmedLog: merged, confirmedState: confirmed, pendingActions: pending, state: reduceLog(confirmed, pending) });
  },

  dropPending: (actionIds) => {
    const { confirmedState, pendingActions } = get();
    if (!confirmedState) return;
    const drop = new Set(actionIds);
    const pending = pendingActions.filter((a) => !drop.has(a.id));
    if (pending.length === pendingActions.length) return;
    set({ pendingActions: pending, state: reduceLog(confirmedState, pending) });
  },

  undo: () => {
    const { baseState, log, pointer } = get();
    if (gate || !baseState || pointer <= 0) return;
    // Automatic follow-ups (a summoned card's focus/tokens) go with the
    // action that caused them — one undo takes back the lot.
    let newPointer = pointer - 1;
    while (newPointer > 0 && log[newPointer].auto) newPointer -= 1;
    set({ pointer: newPointer, state: recompute(baseState, log, newPointer) });
  },

  redo: () => {
    const { baseState, log, pointer } = get();
    if (gate || !baseState || pointer >= log.length) return;
    let newPointer = pointer + 1;
    while (newPointer < log.length && log[newPointer].auto) newPointer += 1;
    set({ pointer: newPointer, state: recompute(baseState, log, newPointer) });
  },

  canUndo: () => get().pointer > 0,
  canRedo: () => get().pointer < get().log.length,

  restartSameDecks: () => {
    const { baseState, netMode } = get();
    // Online, "the same decks" is a fresh board both players must agree on —
    // that's restartNetGame (net/matchHandshake.ts), never a local reset.
    if (gate || !baseState || netMode) return;
    set({ log: [], pointer: 0, state: baseState });
  },

  leaveGame: () => {
    set({ baseState: null, log: [], pointer: 0, state: null, ...NET_RESET });
  },
}));
