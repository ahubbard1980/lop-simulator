import { useEffect } from 'react';
import { GAME_VOLUME } from './volume';

// Background music. Tracks live in public/audio/music/. One <audio> element
// per track, kept for the life of the page, so remounting a screen picks the
// track up where it is instead of stacking a second copy on top.
//
// Browsers refuse to start sound before the player has interacted with the
// page, so if the first play() is blocked we wait for the first click or key
// press and start then.

export const MUSIC = {
  setup: '/audio/music/unease-in-the-loop.mp3',
} as const;

const FADE_MS = 900;
const players = new Map<string, HTMLAudioElement>();
const fades = new Map<HTMLAudioElement, number>();

function player(src: string): HTMLAudioElement {
  let a = players.get(src);
  if (!a) {
    a = new Audio(src);
    a.loop = true;
    a.preload = 'auto';
    a.volume = 0;
    players.set(src, a);
  }
  return a;
}

function fadeTo(a: HTMLAudioElement, target: number, then?: () => void) {
  const prev = fades.get(a);
  if (prev) window.clearInterval(prev);
  const start = a.volume;
  const t0 = performance.now();
  const id = window.setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / FADE_MS);
    a.volume = Math.max(0, Math.min(1, start + (target - start) * k));
    if (k >= 1) {
      window.clearInterval(id);
      fades.delete(a);
      then?.();
    }
  }, 30);
  fades.set(a, id);
}

/** Plays `src` on a loop at `volume` (0–1) while the calling component is mounted. */
export function useMusic(src: string, volume = GAME_VOLUME) {
  useEffect(() => {
    const a = player(src);
    let live = true;
    const gestures = ['pointerdown', 'keydown'] as const;

    const start = () => {
      if (!live) return;
      a.play()
        .then(() => {
          gestures.forEach((g) => window.removeEventListener(g, start));
          if (live) fadeTo(a, volume);
        })
        .catch(() => {
          // Blocked until the player interacts; the listeners below retry.
        });
    };
    gestures.forEach((g) => window.addEventListener(g, start));
    start();

    return () => {
      live = false;
      gestures.forEach((g) => window.removeEventListener(g, start));
      fadeTo(a, 0, () => a.pause());
    };
  }, [src, volume]);
}
