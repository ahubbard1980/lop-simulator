import { useEffect, useRef, useState } from 'react';
import { GAME_VOLUME } from './volume';
import { musicScale, useSoundSettings } from './settings';

// Background music. Tracks live in public/audio/music/. One <audio> element
// per track, kept for the life of the page, so remounting a screen picks the
// track up where it is instead of stacking a second copy on top.
//
// Browsers refuse to start sound before the player has interacted with the
// page, so if the first play() is blocked we wait for the first click or key
// press and start then.
//
// A sound that should play alone (the match intro) can hold the music with
// holdMusic(): any track playing fades out, and none starts, until every
// hold is released.

export const MUSIC = {
  setup: '/audio/music/unease-in-the-loop.mp3',
} as const;

/** A track in a playlist, with how loud it is against the others (1 = as is). */
export interface Track {
  src: string;
  gain?: number;
}

/**
 * The game board's music (Board.tsx): each game starts on a random one, and
 * when it ends another random one follows (never the same twice running).
 * Waits for the match intro to finish. To add a song, put the file in
 * public/audio/music/ and add a line here; give it a `gain` if it's louder
 * or quieter than the rest (against The Watchful D, The War Cry is ~19% quieter and
 * Heavenly Clash ~27% quieter).
 */
export const GAME_TRACKS: readonly Track[] = [
  { src: '/audio/music/the-watchful-d.mp3' },
  { src: '/audio/music/the-war-cry.mp3', gain: 1.2 },
  { src: '/audio/music/heavenly-clash.mp3', gain: 1.35 },
];

let holds = 0;
const holdListeners = new Set<() => void>();

/**
 * Keeps the music silent until the returned release is called (once is
 * enough; later calls do nothing).
 */
export function holdMusic(): () => void {
  holds++;
  holdListeners.forEach((f) => f());
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
    holdListeners.forEach((f) => f());
  };
}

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

interface MusicOptions {
  /** Repeat the track (default). Off: play it once, then call `onEnded`. */
  loop?: boolean;
  /** Called when a track that doesn't loop finishes. */
  onEnded?: () => void;
  /** Start from the top rather than wherever the track was left. */
  fromStart?: boolean;
}

/**
 * Plays `src` at `volume` (0–1, before the player's Master and Music
 * settings) while the calling component is mounted, on a loop unless told
 * otherwise.
 */
export function useMusic(src: string, volume = GAME_VOLUME, opts: MusicOptions = {}) {
  const { loop = true, fromStart = false } = opts;
  const onEnded = useRef(opts.onEnded);
  onEnded.current = opts.onEnded;
  useEffect(() => {
    const a = player(src);
    let live = true;
    const gestures = ['pointerdown', 'keydown'] as const;
    const target = () => volume * musicScale();
    a.loop = loop;
    if (fromStart) a.currentTime = 0;
    const ended = () => live && onEnded.current?.();
    a.addEventListener('ended', ended);

    const start = () => {
      if (!live || holds > 0) return;
      a.play()
        .then(() => {
          gestures.forEach((g) => window.removeEventListener(g, start));
          if (live) fadeTo(a, target());
        })
        .catch(() => {
          // Blocked until the player interacts; the listeners below retry.
        });
    };
    // Held: fade out (if playing) and wait. Released: start again.
    const sync = () => {
      if (holds > 0) fadeTo(a, 0, () => a.pause());
      else start();
    };
    gestures.forEach((g) => window.addEventListener(g, start));
    holdListeners.add(sync);
    sync();

    // The player moving a volume slider: follow it at once (no fade), so
    // the slider feels live. Held music stays silent until released.
    const unfollow = useSoundSettings.subscribe(() => {
      if (!live || holds > 0 || a.paused) return;
      const prev = fades.get(a);
      if (prev) window.clearInterval(prev);
      fades.delete(a);
      a.volume = Math.min(1, target());
    });

    return () => {
      live = false;
      unfollow();
      a.removeEventListener('ended', ended);
      holdListeners.delete(sync);
      gestures.forEach((g) => window.removeEventListener(g, start));
      fadeTo(a, 0, () => a.pause());
    };
  }, [src, volume, loop, fromStart]);
}

/** A random index into a list of `n`, other than `not` when there's a choice. */
function pickOther(n: number, not: number): number {
  if (n < 2) return 0;
  const k = Math.floor(Math.random() * (n - 1));
  return k >= not ? k + 1 : k;
}

/**
 * Plays a playlist while the calling component is mounted: a random track
 * first, from its start, then on each track's end another random one. A
 * one-track list just loops it.
 */
export function useMusicPlaylist(tracks: readonly Track[], volume = GAME_VOLUME) {
  const [i, setI] = useState(() => Math.floor(Math.random() * tracks.length));
  const track = tracks[i] ?? tracks[0];
  useMusic(track.src, volume * (track.gain ?? 1), {
    loop: tracks.length < 2,
    fromStart: true,
    onEnded: () => setI((cur) => pickOther(tracks.length, cur)),
  });
}
