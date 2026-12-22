import { create } from 'zustand';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { buildTutorialState } from './decks';
import { Director, Stopped, type Bubble } from './director';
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
  /** The guided game has been won: the closing screen is up. */
  won: boolean;
  /** Begins the tutorial, or starts it over. */
  start: () => void;
  next: () => void;
  /** Back to the setup screen. */
  leave: () => void;
}

let director: Director | null = null;

/** The screen plays only the player's seat (the script plays Khaz's), and nothing is left open or half-chosen. */
function clearBoard(playing: boolean) {
  const ui = useUIStore.getState();
  ui.setSoloSeat(playing);
  ui.setHoveredCard(null);
  ui.setCombatPlan(null);
  ui.closeLordMenu();
  ui.stopAiming();
  ui.setMarks(null);
}

export const useTutorialStore = create<TutorialStore>((set, get) => ({
  active: false,
  bubble: null,
  nudges: 0,
  won: false,

  start: () => {
    director?.stop();
    clearBoard(true);
    useUIStore.getState().setActiveViewer('p1');
    useGameStore.getState().startGameFromState(buildTutorialState(), false);
    set({ active: true, bubble: null, nudges: 0, won: false });
    const mine = new Director({
      show: (bubble) => set({ bubble }),
      nudge: () => set((s) => ({ nudges: s.nudges + 1 })),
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

  leave: () => {
    if (!get().active) return;
    director?.stop();
    director = null;
    clearBoard(false);
    set({ active: false, bubble: null, won: false });
    useGameStore.getState().leaveGame();
  },
}));
