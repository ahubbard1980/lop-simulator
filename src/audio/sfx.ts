import type { MouseEvent } from 'react';
import { GAME_VOLUME } from './volume';

// Short sound effects. Clips live in public/audio/sfx/. Each clip keeps a
// small pool of <audio> elements so quick repeat clicks overlap instead of
// cutting each other off. A sound can be one clip or several layered clips
// that start together.

export interface Sfx {
  src: string;
  /** Seconds of lead-in to skip, so the sound lands on the click itself. */
  start?: number;
  /**
   * When it has faded out and stops: seconds into the clip, counted from
   * `start` in real time (so a slowed clip still stops on time). The whole
   * clip if absent.
   */
  end?: number;
  /** How long the fade before `end` lasts, in seconds. Default 0.15. */
  fade?: number;
  /**
   * A long clip that restarts instead of stacking: a second play cuts the
   * first one off, so quick repeat clicks don't pile up copies of it.
   */
  single?: boolean;
  /**
   * Loudness against the shared game volume (1 = the same). Short sharp
   * clips sound louder than music at the same setting, so they sit lower.
   */
  gain?: number;
  /**
   * Playback speed with the pitch following it: below 1 is slower and
   * deeper (0.85 ≈ three semitones down). Default 1.
   */
  rate?: number;
}

/** One clip, or several layered and started together. */
export type Sound = Sfx | readonly Sfx[];

export const SFX = {
  // The clip swells for ~0.45s before the click; start just ahead of it.
  click: { src: '/audio/sfx/ui-click.mp3', start: 0.4, gain: 0.55 },
  // Picking a deck in the Starter Deck / My Deck lists: the click (silent
  // for ~0.4s) layered with a ~4s swell (silent for ~0.17s).
  deckSelect: [
    { src: '/audio/sfx/deck-select.mp3', start: 0.42, gain: 0.55 },
    { src: '/audio/sfx/deck-select-swell.mp3', start: 0.17, single: true },
  ],
  // The ~8s clash that opens a match: it starts with the VS screen
  // (VsScreen.tsx) and carries on into the game. Silent for ~0.2s.
  matchIntro: { src: '/audio/sfx/match-intro.mp3', start: 0.2, single: true },
} satisfies Record<string, Sound>;

export type SfxName = keyof typeof SFX;

const POOL = 4;
const pools = new Map<string, { els: HTMLAudioElement[]; next: number }>();

function poolFor(sfx: Sfx) {
  let pool = pools.get(sfx.src);
  if (!pool) {
    const els = Array.from({ length: sfx.single ? 1 : POOL }, () => {
      const a = new Audio(sfx.src);
      a.preload = 'auto';
      return a;
    });
    pool = { els, next: 0 };
    pools.set(sfx.src, pool);
  }
  return pool;
}

/** The pending stop of a clip cut short by `end`, so a replay can cancel it. */
const stops = new Map<HTMLAudioElement, number>();

function stopAt(a: HTMLAudioElement, sfx: Sfx, volume: number) {
  window.clearInterval(stops.get(a));
  stops.delete(a);
  if (sfx.end === undefined) return;
  const fadeMs = (sfx.fade ?? 0.15) * 1000;
  const fadeFrom = (sfx.end - (sfx.start ?? 0)) * 1000 - fadeMs;
  const t0 = performance.now() + Math.max(0, fadeFrom);
  const id = window.setInterval(() => {
    const k = (performance.now() - t0) / fadeMs;
    if (k < 0) return;
    if (k >= 1) {
      a.pause();
      window.clearInterval(id);
      stops.delete(a);
      return;
    }
    a.volume = volume * (1 - k);
  }, 25);
  stops.set(a, id);
}

const layersOf = (sound: Sound): readonly Sfx[] => ('src' in sound ? [sound] : sound);

/** Loads a sound's clips ahead of their first use so the first play isn't late. */
export function preloadSfx(sound: Sound) {
  layersOf(sound).forEach(poolFor);
}

export function playSfx(sound: Sound, volume = GAME_VOLUME) {
  for (const sfx of layersOf(sound)) {
    const pool = poolFor(sfx);
    const a = pool.els[pool.next];
    pool.next = (pool.next + 1) % pool.els.length;
    const level = Math.min(1, volume * (sfx.gain ?? 1));
    a.volume = level;
    a.preservesPitch = false;
    a.playbackRate = sfx.rate ?? 1;
    a.currentTime = sfx.start ?? 0;
    stopAt(a, sfx, level);
    a.play().catch(() => {
      // Blocked or not loaded yet; a missed click sound isn't worth surfacing.
    });
  }
}

/**
 * Click handler for a menu's container: plays the click sound whenever a
 * button inside it is pressed. Disabled buttons stay silent. A button can
 * ask for a different sound with data-sfx="<SfxName>", or none with "none".
 */
export function clickSoundFor(e: MouseEvent) {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('button, [role="button"]');
  if (!btn || (btn as HTMLButtonElement).disabled || btn.getAttribute('aria-disabled') === 'true') return;
  const name = btn.dataset.sfx;
  // data-sfx="none": the button's own sound plays from elsewhere.
  if (name === 'none') return;
  playSfx(name && name in SFX ? SFX[name as SfxName] : SFX.click);
}
