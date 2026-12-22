import { useEffect, useRef, useState } from 'react';
import { theDesk } from './mixer';
import { versioned } from './versions';
import { GAME_VOLUME } from './volume';
import { musicScale, useSoundSettings } from './settings';

// Background music. Tracks live in public/audio/music/. One <audio> element
// per track, kept for the life of the page, so remounting a screen picks the
// track up where it is instead of stacking a second copy on top. Each plays
// into the mixing desk's music channel (mixer.ts), where big moments dip it.
//
// Browsers refuse to start sound before the player has interacted with the
// page, so if the first play() is blocked we wait for the first click or key
// press and start then.
//
// A sound that should play alone (the match intro) can hold the music with
// holdMusic(): any track playing fades out, and none starts, until every
// hold is released. A sound meant to sit over the music (the Concentrate
// drone) can lower it a little instead with duckMusic().

export const MUSIC = {
  setup: '/audio/music/unease-in-the-loop.mp3',
  /**
   * Under the Concentrate phase (ConcentrateAmbience.tsx): a meditative
   * drone, looped. The steady middle of the 30s original (1.5s–21.5s,
   * between its swell in and its long fade out) made into a 17s loop whose
   * last 3s crossfade into its start, mono (the original's channels were
   * all but identical), lifted 20dB (it was very quiet, peaks ~0.055) — a
   * WAV, so the loop has no MP3 gap at the seam.
   */
  concentrate: '/audio/music/concentrate-drone.wav',
  /**
   * The match's Victory screen (MatchFlow.tsx MatchOutro), alone — the
   * board's music holds while it plays. 57s, looped (it fades out at its
   * end, so the seam is soft); ~40% quieter than The Watchful D.
   */
  victory: '/audio/music/triumph-in-a-flash.mp3',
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
 * Heavenly Clash ~27% quieter, The Half-Step Above ~31% quieter).
 */
export const GAME_TRACKS: readonly Track[] = [
  { src: '/audio/music/the-watchful-d.mp3' },
  { src: '/audio/music/the-war-cry.mp3', gain: 1.2 },
  { src: '/audio/music/heavenly-clash.mp3', gain: 1.35 },
  { src: '/audio/music/the-half-step-above.mp3', gain: 1.45 },
];

/**
 * The Deck Builder's music (DeckBuilder.tsx), played like the board's: a
 * random one first, then another each time one ends. Gains here are against
 * the setup theme (Unease in the Loop), the screen you come from: Silent
 * Resolve is ~15% louder as recorded, Quiet Light Rising ~30% louder.
 */
export const DECK_BUILDER_TRACKS: readonly Track[] = [
  { src: '/audio/music/silent-resolve.mp3', gain: 0.85 },
  { src: '/audio/music/quiet-light-rising.mp3', gain: 0.75 },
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

let ducks = 0;
const duckListeners = new Set<() => void>();
/** How loud ducked music plays, against its usual level (~-4.4dB). */
const DUCK_LEVEL = 0.6;
const DUCK_FADE_MS = 1500;

/**
 * Lowers the music (every track that ducks — see MusicOptions) a little
 * until the returned release is called (once is enough).
 */
export function duckMusic(): () => void {
  ducks++;
  duckListeners.forEach((f) => f());
  let released = false;
  return () => {
    if (released) return;
    released = true;
    ducks--;
    duckListeners.forEach((f) => f());
  };
}

const FADE_MS = 900;
const players = new Map<string, HTMLAudioElement>();
const fades = new Map<HTMLAudioElement, number>();

function player(src: string): HTMLAudioElement {
  let a = players.get(src);
  if (!a) {
    a = new Audio(versioned(src));
    a.loop = true;
    a.preload = 'auto';
    // Its level is set on the desk, not the element: a phone ignores an element's volume.
    const { ctx, music } = theDesk();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    // (Not possible on the silent desk mixer.ts falls back to: then it's just quiet.)
    if ('createMediaElementSource' in ctx) ctx.createMediaElementSource(a).connect(gain).connect(music);
    else (a as HTMLAudioElement).muted = true;
    levels.set(a, { gain, now: 0 });
    players.set(src, a);
  }
  return a;
}

/** Each track's level, and the control that sets it. */
const levels = new Map<HTMLAudioElement, { gain: GainNode; now: number }>();
const levelOf = (a: HTMLAudioElement) => levels.get(a)?.now ?? 0;
function setLevel(a: HTMLAudioElement, v: number) {
  const l = levels.get(a);
  if (!l) return;
  l.now = Math.max(0, Math.min(1, v));
  l.gain.gain.setTargetAtTime(l.now, l.gain.context.currentTime, 0.015);
}

function fadeTo(a: HTMLAudioElement, target: number, then?: () => void, ms = FADE_MS) {
  const prev = fades.get(a);
  if (prev) window.clearInterval(prev);
  const start = levelOf(a);
  const t0 = performance.now();
  const id = window.setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    setLevel(a, start + (target - start) * k);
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
  /** Lowered while duckMusic() is in force (default). Off for the sound doing the ducking. */
  ducks?: boolean;
  /** Plays through holdMusic() — for a track that holds the rest so it can play alone. */
  solo?: boolean;
}

/**
 * Plays `src` at `volume` (0–1, before the player's Master and Music
 * settings) while the calling component is mounted, on a loop unless told
 * otherwise.
 */
export function useMusic(src: string, volume = GAME_VOLUME, opts: MusicOptions = {}) {
  const { loop = true, fromStart = false, ducks: ducksToo = true, solo = false } = opts;
  const onEnded = useRef(opts.onEnded);
  onEnded.current = opts.onEnded;
  useEffect(() => {
    const a = player(src);
    let live = true;
    const held = () => !solo && holds > 0;
    // A tap only counts once the finger lifts.
    const gestures = ['pointerdown', 'pointerup', 'keydown'] as const;
    const target = () => volume * musicScale() * (ducksToo && ducks > 0 ? DUCK_LEVEL : 1);
    a.loop = loop;
    if (fromStart) a.currentTime = 0;
    const ended = () => live && onEnded.current?.();
    a.addEventListener('ended', ended);

    const start = () => {
      if (!live || held()) return;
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
      if (held()) fadeTo(a, 0, () => a.pause());
      else start();
    };
    gestures.forEach((g) => window.addEventListener(g, start));
    holdListeners.add(sync);
    sync();
    // Ducked or let back up: ease to the new level.
    const duck = () => {
      if (live && ducksToo && !held() && !a.paused) fadeTo(a, target(), undefined, DUCK_FADE_MS);
    };
    duckListeners.add(duck);

    // The player moving a volume slider: follow it at once (no fade), so
    // the slider feels live. Held music stays silent until released.
    const unfollow = useSoundSettings.subscribe(() => {
      if (!live || held() || a.paused) return;
      const prev = fades.get(a);
      if (prev) window.clearInterval(prev);
      fades.delete(a);
      setLevel(a, target());
    });

    return () => {
      live = false;
      unfollow();
      a.removeEventListener('ended', ended);
      holdListeners.delete(sync);
      duckListeners.delete(duck);
      gestures.forEach((g) => window.removeEventListener(g, start));
      fadeTo(a, 0, () => a.pause());
    };
  }, [src, volume, loop, fromStart, ducksToo, solo]);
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
