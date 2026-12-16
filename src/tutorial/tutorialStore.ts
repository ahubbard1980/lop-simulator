import { create } from 'zustand';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { buildTutorialState } from './decks';
import { Director, Stopped, type Bubble, type Pop } from './director';
import { playTutorial } from './script';

const DONE_KEY = 'lop-tutorial-done';

/** Has this browser finished the tutorial before? */
export function tutorialFinishedBefore(): boolean {
  try {
    return localStorage.getItem(DONE_KEY) === '1';
  } catch {
    return false;
  }
}

interface TutorialStore {
  active: boolean;
  bubble: Bubble | null;
  /** Counts the refused moves: each one shakes the bubble. */
  nudges: number;
  pops: Pop[];
  /** The guided game has been won: the closing screen is up. */
  won: boolean;
  /** Begins the tutorial, or starts it over. */
  start: () => void;
  next: () => void;
  endPop: (id: number) => void;
  /** Back to the setup screen. */
  leave: () => void;
}

let director: Director | null = null;

export const useTutorialStore = create<TutorialStore>((set, get) => ({
  active: false,
  bubble: null,
  nudges: 0,
  pops: [],
  won: false,

  start: () => {
    director?.stop();
    useUIStore.getState().setActiveViewer('p1');
    useGameStore.getState().startGameFromState(buildTutorialState(), false);
    set({ active: true, bubble: null, nudges: 0, pops: [], won: false });
    const mine = new Director({
      show: (bubble) => set({ bubble }),
      nudge: () => set((s) => ({ nudges: s.nudges + 1 })),
      pop: (p) => set((s) => ({ pops: [...s.pops, p] })),
    });
    director = mine;
    playTutorial(mine)
      .then(() => {
        if (director !== mine) return;
        try {
          localStorage.setItem(DONE_KEY, '1');
        } catch {
          /* private browsing: it just won't be remembered */
        }
        set({ won: true, bubble: null });
      })
      .catch((e) => {
        if (!(e instanceof Stopped)) throw e;
      });
  },

  next: () => director?.next(),
  endPop: (id) => set((s) => ({ pops: s.pops.filter((p) => p.id !== id) })),

  leave: () => {
    if (!get().active) return;
    director?.stop();
    director = null;
    set({ active: false, bubble: null, pops: [], won: false });
    useGameStore.getState().leaveGame();
  },
}));
