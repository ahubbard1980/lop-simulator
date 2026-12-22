import { create } from 'zustand';
import type { PlayerId } from '../engine/types';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import type { LinkState, OutboxStatus } from './roomActions';

/** The room to come back to after signing in again part-way through a match, when that means leaving the page. */
export const REJOIN_KEY = 'lop.rejoin';

interface MultiplayerState {
  roomId: string | null;
  code: string | null;
  mySeat: PlayerId | null;
  isHost: boolean;
  connectionStatus: 'idle' | 'waiting' | 'active' | 'error';
  opponentName: string | null;
  /** Which "game" within this room is current — bumped by an in-place
   * restart (Settings modal's "Start New Game" while online) so a client
   * can tell a fresh room_actions row apart from the previous game's
   * history. See rooms.ts's restartRoom / roomActions.ts's subscribeRoomActions. */
  gameEpoch: number;
  /** Unsubscribe functions for the room-row and room_actions channels, set once a match goes active. */
  unsubscribers: (() => void)[];

  // Connection health (see components/NetStatus.tsx) ------------------------
  /** The browser's own online/offline flag. */
  online: boolean;
  /** The room_actions realtime channel. */
  link: LinkState;
  /** My moves not yet written to the server. */
  outbox: OutboxStatus;
  /** Whether the opponent's client is connected right now; null = can't tell (side channel unavailable). */
  opponentOnline: boolean | null;
  /** The opponent, or the game itself, is on another version of the app. */
  versionMismatch: boolean;
  /** What's being done about that: reloading to get the update, or carrying the match over to it. */
  updating: 'reload' | 'carry' | null;
  /** This client has caught up with the whole current game (false right after attaching or a restart). */
  synced: boolean;
  /** The boards disagreed: 'repairing' while rebuilding from the server, 'persistent' if they still disagree afterwards. */
  desync: 'none' | 'repairing' | 'persistent';
  /** The server refused one of my moves (it was taken back off my board). */
  rejectedMove: string | null;

  setSession: (fields: Partial<Omit<MultiplayerState, 'unsubscribers' | 'setSession' | 'addUnsubscriber' | 'leaveNetGame' | 'reset'>>) => void;
  addUnsubscriber: (fn: () => void) => void;
  reset: () => void;
  /** Tears down Realtime subscriptions, then resets both this store and the game store. */
  leaveNetGame: () => void;
}

type Data = Omit<MultiplayerState, 'setSession' | 'addUnsubscriber' | 'reset' | 'leaveNetGame'>;

const INITIAL: Data = {
  roomId: null,
  code: null,
  mySeat: null,
  isHost: false,
  connectionStatus: 'idle',
  opponentName: null,
  gameEpoch: 1,
  unsubscribers: [],
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  link: 'connecting',
  outbox: { queued: 0, failing: false, lastError: null },
  opponentOnline: null,
  versionMismatch: false,
  updating: null,
  synced: false,
  desync: 'none',
  rejectedMove: null,
};

// Bug this fixes: App.tsx's ?room=CODE rejoin effect re-runs on every fresh
// mount of SetupScreen (its "have I already tried this" ref resets, since
// it's a brand-new component instance each time Board unmounts). Leaving a
// match remounts SetupScreen, so without clearing the param here, a
// signed-in participant would be silently pulled right back into the same
// room on every leave attempt — "won't let me exit the game".
function clearRoomFromUrl() {
  sessionStorage.removeItem(REJOIN_KEY);
  const url = new URL(window.location.href);
  if (!url.searchParams.has('room')) return;
  url.searchParams.delete('room');
  window.history.replaceState({}, '', url.toString());
}

export const useMultiplayerStore = create<MultiplayerState>((set, get) => ({
  ...INITIAL,

  setSession: (fields) => set(fields),
  addUnsubscriber: (fn) => set((s) => ({ unsubscribers: [...s.unsubscribers, fn] })),
  reset: () => {
    get().unsubscribers.forEach((fn) => fn());
    clearRoomFromUrl();
    set({ ...INITIAL, online: navigator.onLine });
  },

  leaveNetGame: () => {
    get().unsubscribers.forEach((fn) => fn());
    clearRoomFromUrl();
    set({ ...INITIAL, online: navigator.onLine });
    // Back to the local seat — a guest (p2) would otherwise carry their
    // online seat into Goldfish.
    useUIStore.getState().setActiveViewer('p1');
    useGameStore.getState().leaveGame();
  },
}));
