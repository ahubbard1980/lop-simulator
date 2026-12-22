import { sfxScale, useSoundSettings } from './settings';
import { reportError } from '../report';
import { versioned } from './versions';
import { GAME_VOLUME } from './volume';

// The mixing desk every sound goes through, on Web Audio. Sound effects:
//
//   clip → its level and fade → its place, left to right ─┬→ glue ─┬→ volume → speakers
//                                                         └→ room ─┘
//
// The room is one shared echo, so sounds from different recordings sit in the
// same space. The glue is a gentle compressor that only works on the biggest
// moments, so several blows at once don't pile up. Voices skip both. Music
// (music.ts) comes in on a channel of its own, which dips for a moment under
// the sounds that ask it to.

/** What a clip is played with: see Sfx in sfx.ts. */
export interface PlayOptions {
  start?: number;
  end?: number;
  fade?: number;
  gain: number;
  rate: number;
  /** Left (-1) to right (1). */
  pan?: number;
  /** How much of it goes to the room: 0 (none) to 1. */
  space?: number;
  /** A voice: past the glue and the room. */
  voice?: boolean;
}

export interface Desk {
  ctx: BaseAudioContext;
  effects: AudioNode;
  room: AudioNode;
  voices: AudioNode;
  /** Every sound effect and voice, at the game's volume. */
  volume: GainNode;
  /** The music's channel, dipped by dipMusic(). */
  music: GainNode;
}

/** The room: a stone hall, ~1.3s, with a few early reflections. Made here rather than loaded, the same every time. */
function hall(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.round(rate * 1.3);
  const buffer = ctx.createBuffer(2, length, rate);
  let seed = 7;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  const early = [0.013, 0.021, 0.034, 0.047];
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    let low = 0;
    const from = Math.round(rate * 0.012);
    for (let i = from; i < length; i++) {
      const t = i / rate;
      // Stone and distance soak up the top first: duller as it dies away.
      const k = 0.55 * Math.exp(-t * 3.2) + 0.05;
      low += k * (noise() - low);
      d[i] = low * Math.exp(-t * 5.2);
    }
    early.forEach((t, n) => {
      d[Math.round(rate * (t + (ch ? 0.0031 : 0)))] += (0.5 / (n + 1)) * (n % 2 ? -1 : 1);
    });
  }
  return buffer;
}

/** The compressor makes up for what it takes off, by a set amount: this takes that back, so quiet sounds pass through unchanged. */
const GLUE_MAKEUP = 0.682;
/** Into the compressor quieter, and back up after: it starts to work at the level of a blow landing. */
const GLUE_IN = 0.25;

/** Builds the desk on a context (an offline one too, for measuring). */
export function buildDesk(ctx: BaseAudioContext): Desk {
  const volume = ctx.createGain();
  volume.connect(ctx.destination);

  const into = ctx.createGain();
  into.gain.value = GLUE_IN;
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -12;
  glue.knee.value = 8;
  glue.ratio.value = 3;
  glue.attack.value = 0.006;
  glue.release.value = 0.18;
  const out = ctx.createGain();
  out.gain.value = (1 / GLUE_IN) * GLUE_MAKEUP;
  into.connect(glue).connect(out).connect(volume);

  const room = ctx.createConvolver();
  room.buffer = hall(ctx);
  // No echo of the lowest rumble, which would only turn to mud.
  const clear = ctx.createBiquadFilter();
  clear.type = 'highpass';
  clear.frequency.value = 180;
  const back = ctx.createGain();
  back.gain.value = 1.6;
  clear.connect(room).connect(back).connect(into);

  const music = ctx.createGain();
  music.connect(ctx.destination);
  return { ctx, effects: into, room: clear, voices: volume, volume, music };
}

/** Starts a clip on a desk at `at` (its clock); returns the source and the gain that fades it, and how long it lasts. */
export function playOn(desk: Desk, buffer: AudioBuffer, o: PlayOptions, at = desk.ctx.currentTime) {
  const { ctx } = desk;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = o.rate;
  const start = Math.min(o.start ?? 0, buffer.duration);
  const seconds = Math.min((buffer.duration - start) / o.rate, o.end === undefined ? Infinity : o.end - start);

  const level = ctx.createGain();
  // Cut into partway, a clip is eased in over a few milliseconds so it doesn't tick.
  if (start > 0) {
    level.gain.setValueAtTime(0, at);
    level.gain.linearRampToValueAtTime(o.gain, at + 0.004);
  } else level.gain.setValueAtTime(o.gain, at);
  if (o.end !== undefined) {
    const fade = Math.min(o.fade ?? 0.15, seconds * 0.9);
    level.gain.setValueAtTime(o.gain, at + seconds - fade);
    level.gain.linearRampToValueAtTime(0, at + seconds);
  }
  source.connect(level);

  let tail: AudioNode = level;
  if (o.pan) {
    const place = ctx.createStereoPanner();
    place.pan.value = o.pan;
    tail = level.connect(place);
  }
  tail.connect(o.voice ? desk.voices : desk.effects);
  if (o.space && !o.voice) {
    const send = ctx.createGain();
    send.gain.value = o.space;
    tail.connect(send).connect(desk.room);
  }
  source.start(at, start);
  source.stop(at + seconds + 0.02);
  return { source, level, seconds };
}

// ---- The game's own desk

let desk: (Desk & { ctx: AudioContext }) | null = null;

/** The desk, set up the first time anything needs it. */
export function theDesk(): Desk & { ctx: AudioContext } {
  if (desk) return desk;
  let ctx: AudioContext;
  try {
    ctx = new AudioContext({ latencyHint: 'interactive' });
  } catch (error) {
    // No sound to be had here. The game goes on without: everything plays on a
    // desk that never runs.
    reportError('sound', error);
    ctx = new OfflineAudioContext(2, 1, 48000) as unknown as AudioContext;
  }
  const made = { ...buildDesk(ctx), ctx };
  desk = made;
  const follow = () => made.volume.gain.setTargetAtTime(GAME_VOLUME * sfxScale(), ctx.currentTime, 0.015);
  made.volume.gain.value = GAME_VOLUME * sfxScale();
  useSoundSettings.subscribe(follow);
  // Browsers keep sound off until the player does something, and a phone can
  // take it back (a call, the lock screen): any press turns it on again. So
  // does one when it says it's running but its clock has stopped, as when
  // the headphones it was playing to have gone.
  let seen = { clock: 0, at: performance.now() };
  const wake = () => {
    const now = performance.now();
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    else if (now - seen.at < 500) return;
    else if (seen.clock > 0 && ctx.currentTime - seen.clock < 0.01) {
      ctx
        .suspend()
        .then(() => ctx.resume())
        .catch(() => {});
    }
    seen = { clock: ctx.currentTime, at: now };
  };
  ['pointerdown', 'pointerup', 'keydown', 'touchend'].forEach((e) => window.addEventListener(e, wake, { capture: true, passive: true }));
  return made;
}

const decoded = new Map<string, AudioBuffer>();
const loading = new Map<string, Promise<AudioBuffer>>();
let decoder: OfflineAudioContext | null = null;

/** Fetches and decodes a clip, once. */
export function loadClip(src: string): Promise<AudioBuffer> {
  let p = loading.get(src);
  if (!p) {
    p = fetch(versioned(src))
      .then((r) => {
        if (!r.ok) throw new Error(`${src}: ${r.status}`);
        return r.arrayBuffer();
      })
      .then((bytes) => (decoder ??= new OfflineAudioContext(2, 1, 48000)).decodeAudioData(bytes))
      .then((b) => {
        decoded.set(src, b);
        return b;
      });
    // Not kept if it failed, so the next play tries again.
    p.catch(() => loading.delete(src));
    loading.set(src, p);
  }
  return p;
}

/** A sound under way. */
export interface Playing {
  /** Sounding, or about to (still loading). */
  readonly playing: boolean;
  /** How long it has left, in ms (0: it's over). */
  readonly left: number;
  /** Stops it, over a moment so it doesn't click. */
  stop(fadeMs?: number): void;
  /** Calls `f` once it's over, whether it ended, was stopped or never started. */
  onEnd(f: () => void): void;
}

/** How long a sound waits for the speakers or headphones to wake, in ms: Bluetooth and HDMI ones can take a second or more. */
const WAKE_MS = 3000;

/**
 * Plays a clip on the game's desk. If it's still loading, or the browser
 * hasn't let the page make sound yet, it plays as soon as it can, unless
 * that's more than `patience` ms late: then its moment has gone.
 */
export function playClip(src: string, o: PlayOptions, patience: number, onStart?: (seconds: number) => void): Playing {
  const d = theDesk();
  const ends: (() => void)[] = [];
  let state: 'waiting' | 'on' | 'over' = 'waiting';
  let voice: ReturnType<typeof playOn> | null = null;
  let until = 0;
  const over = () => {
    if (state === 'over') return;
    state = 'over';
    ends.splice(0).forEach((f) => f());
  };
  const begin = (buffer: AudioBuffer) => {
    if (state !== 'waiting') return;
    state = 'on';
    voice = playOn(d, buffer, o);
    until = d.ctx.currentTime + voice.seconds;
    voice.source.onended = over;
    onStart?.(voice.seconds);
  };
  const ready = decoded.get(src);
  if (ready && d.ctx.state === 'running') begin(ready);
  else {
    const late = window.setTimeout(over, d.ctx.state === 'running' ? patience : Math.max(patience, WAKE_MS));
    Promise.all([loadClip(src), d.ctx.state === 'running' ? null : d.ctx.resume()])
      .then(([buffer]) => begin(buffer), over)
      .finally(() => window.clearTimeout(late));
  }
  return {
    get playing() {
      return state !== 'over';
    },
    get left() {
      return state === 'over' ? 0 : state === 'waiting' ? 3000 : Math.max(0, (until - d.ctx.currentTime) * 1000);
    },
    stop(fadeMs = 40) {
      if (state === 'on' && voice) {
        const now = d.ctx.currentTime;
        voice.level.gain.cancelScheduledValues(now);
        voice.level.gain.setTargetAtTime(0, now, fadeMs / 3000);
        voice.source.stop(now + fadeMs / 1000 + 0.02);
      }
      over();
    },
    onEnd(f) {
      if (state === 'over') f();
      else ends.push(f);
    },
  };
}

// ---- The music making way

let dips: { db: number; until: number }[] = [];
let dipTimer = 0;

function settleMusic() {
  const d = theDesk();
  const now = performance.now();
  dips = dips.filter((x) => x.until > now);
  const db = dips.reduce((low, x) => Math.min(low, x.db), 0);
  const falling = 10 ** (db / 20) < d.music.gain.value - 0.001;
  // Out of the way quickly, back in gently.
  d.music.gain.setTargetAtTime(10 ** (db / 20), d.ctx.currentTime, falling ? 0.04 : 0.35);
  window.clearTimeout(dipTimer);
  if (dips.length) dipTimer = window.setTimeout(settleMusic, Math.max(20, Math.min(...dips.map((x) => x.until)) - now));
}

/** Lowers the music by `db` for `seconds`, then lets it back up. The deepest dip wins; they don't add up. */
export function dipMusic(db: number, seconds: number) {
  dips.push({ db: -Math.abs(db), until: performance.now() + seconds * 1000 });
  settleMusic();
}
