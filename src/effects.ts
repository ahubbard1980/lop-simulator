import { create } from 'zustand';

// How much the game moves when nothing is happening.
//
// The board is never still: a Lord's aura alone is a hundred small things
// smouldering, drifting and turning. A strong computer draws them at its
// screen's full rate and doesn't notice. A weaker one spends all it has on
// them, and everything else (dragging a card, a hit landing) stutters. So:
//
//   Full      everything, as fast as the screen goes
//   Balanced  everything, but what drifts in the background moves 20 times a
//             second, and waits while a card is being dragged. Cards,
//             combat and anything that answers the player still run at
//             full rate.
//   Low       the background holds still, without its smoke and sparks
//   Auto      Full, stepping down if the game can't keep up
//
// It's this device's own setting, not the account's.

export type EffectsLevel = 'full' | 'balanced' | 'low';
export type EffectsChoice = 'auto' | EffectsLevel;
export const EFFECTS_CHOICES: { id: EffectsChoice; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'full', label: 'Full' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'low', label: 'Low' },
];

const CHOICE_KEY = 'lop-effects';
/** What Auto came down to, kept for the visit so each game doesn't stutter its way there again. */
const AUTO_KEY = 'lop-effects-auto';
const isLevel = (v: string | null): v is EffectsLevel => v === 'full' || v === 'balanced' || v === 'low';

const read = (store: () => Storage, key: string): string | null => {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
};
const write = (store: () => Storage, key: string, value: string) => {
  try {
    store().setItem(key, value);
  } catch {
    /* private browsing: it lasts until the page closes */
  }
};

interface EffectsState {
  choice: EffectsChoice;
  /** What's in force: the choice, or what Auto has settled on. */
  level: EffectsLevel;
  choose: (choice: EffectsChoice) => void;
}

const savedChoice = read(() => localStorage, CHOICE_KEY);
const savedAuto = read(() => sessionStorage, AUTO_KEY);
const choice: EffectsChoice = isLevel(savedChoice) ? savedChoice : 'auto';
const autoLevel = (): EffectsLevel => {
  const v = read(() => sessionStorage, AUTO_KEY);
  return isLevel(v) ? v : 'full';
};

export const useEffects = create<EffectsState>((set) => ({
  choice,
  level: choice === 'auto' ? (isLevel(savedAuto) ? savedAuto : 'full') : choice,
  choose: (next) => {
    write(() => localStorage, CHOICE_KEY, next);
    // Choosing Auto again gives it a fresh start.
    if (next === 'auto') write(() => sessionStorage, AUTO_KEY, 'full');
    set({ choice: next, level: next === 'auto' ? autoLevel() : next });
  },
}));

const mark = (level: EffectsLevel) => {
  document.documentElement.dataset.effects = level;
};
mark(useEffects.getState().level);
useEffects.subscribe((s) => mark(s.level));

// ---------------------------------------------------------------------------
// Balanced: the background's animations, stepped by hand
// ---------------------------------------------------------------------------

/** How often the background moves in Balanced. */
export const STEP_MS = 50;
/** How often to look for ones that have started since. */
const LOOK_EVERY = 10;
/** What counts as background: always moving, and not saying anything by it. */
const AMBIENT = '.lord-aura-fx, .initiative-indicator, .ascended-field, .pass-action-btn';

function stepBackground(root: HTMLElement): () => void {
  let held: Animation[] = [];
  let smoke: SVGSVGElement[] = [];
  let step = 0;
  let last = performance.now();

  const look = () => {
    root.querySelectorAll(AMBIENT).forEach((el) =>
      el.getAnimations({ subtree: true }).forEach((a) => {
        if (a.playState !== 'running' || a.effect?.getTiming().iterations !== Infinity) return;
        a.pause();
        held.push(a);
      }),
    );
    // The smoke's own churning is a different kind of animation (SVG's).
    smoke = [...root.querySelectorAll<SVGSVGElement>('svg.smoke-defs')];
    smoke.forEach((svg) => svg.pauseAnimations());
  };

  const timer = setInterval(() => {
    const now = performance.now();
    // Back from another tab: carry on from where it was, not from where it would be.
    const passed = Math.min(now - last, STEP_MS * 3);
    last = now;
    // A card in hand comes first: the background waits till it's put down.
    if (document.hidden || document.querySelector('.dragging-active')) return;
    if (step++ % LOOK_EVERY === 0) look();
    // Setting the time of one that has ended would start it again.
    held = held.filter((a) => a.playState === 'paused');
    held.forEach((a) => {
      a.currentTime = Number(a.currentTime ?? 0) + passed * a.playbackRate;
    });
    smoke.forEach((svg) => svg.setCurrentTime(svg.getCurrentTime() + passed / 1000));
  }, STEP_MS);

  return () => {
    clearInterval(timer);
    held.forEach((a) => {
      if (a.playState === 'paused') a.play();
    });
    smoke.forEach((svg) => svg.unpauseAnimations());
  };
}

// ---------------------------------------------------------------------------
// Auto: whether this device keeps up
// ---------------------------------------------------------------------------

const FIRST_LOOK_MS = 4000;
const LOOK_AGAIN_MS = 8000;
const SAMPLE_FRAMES = 60;
/** Frames taking longer than this on average is falling behind: under 50 a second, then under 25. (The average: stutter hides between quick frames.) */
const TOO_LONG_MS: Record<EffectsLevel, number> = { full: 20, balanced: 40, low: Infinity };
const NEXT_DOWN: Record<EffectsLevel, EffectsLevel> = { full: 'balanced', balanced: 'low', low: 'low' };

function watchFrameRate(): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let raf = 0;
  let slow: boolean[] = [];

  const sample = () => {
    const gaps: number[] = [];
    let last = 0;
    const frame = (now: number) => {
      if (last) gaps.push(now - last);
      last = now;
      if (gaps.length < SAMPLE_FRAMES) {
        raf = requestAnimationFrame(frame);
        return;
      }
      timer = setTimeout(sample, LOOK_AGAIN_MS);
      // A window that's covered or in another tab is slowed on purpose.
      if (document.hidden || gaps.some((g) => g > 1000)) return;
      const average = gaps.reduce((a, b) => a + b) / gaps.length;
      const { level } = useEffects.getState();
      slow = [...slow, average > TOO_LONG_MS[level]].slice(-3);
      // Two of the last three: one busy moment doesn't settle it, nor one quiet one.
      if (slow.filter(Boolean).length < 2) return;
      slow = [];
      write(() => sessionStorage, AUTO_KEY, NEXT_DOWN[level]);
      useEffects.setState({ level: NEXT_DOWN[level] });
    };
    raf = requestAnimationFrame(frame);
  };
  timer = setTimeout(sample, FIRST_LOOK_MS);
  return () => {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
  };
}

/** Runs `start` for as long as `when` holds. */
function during(when: (s: EffectsState) => boolean, start: () => () => void): () => void {
  let stop: (() => void) | null = null;
  const apply = (s: EffectsState) => {
    if (when(s)) stop ??= start();
    else {
      stop?.();
      stop = null;
    }
  };
  apply(useEffects.getState());
  const unsubscribe = useEffects.subscribe(apply);
  return () => {
    unsubscribe();
    stop?.();
  };
}

/** For as long as the page is open (main.tsx): the setup screen's Lord has an aura too. */
export const runEffects = () => during((s) => s.level === 'balanced', () => stepBackground(document.body));

/** While a board is up (Board.tsx). Not before: a page still loading is slow for other reasons. */
export const watchEffects = () => during((s) => s.choice === 'auto' && s.level !== 'low', watchFrameRate);
