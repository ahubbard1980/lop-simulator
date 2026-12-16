import { duckMusic } from '../audio/music';
import { sfxScale, useSoundSettings } from '../audio/settings';
import { GAME_VOLUME } from '../audio/volume';
import type { LineId } from './lines';

// Curasais reading the tutorial's bubbles aloud. The clips are
// src/tutorial/voice/<line>.mp3, made by scripts/makeTutorialVoice.mjs; a
// line without one is simply silent. One line at a time: the next bubble, or
// making the move, cuts the last one short. The music dips under it.

/** Speech RMS ~0.15, set level with Elowen's and Ragnar's lines (voices.ts; RMS × gain ≈ 0.3–0.4). */
const GAIN = 2.6;
/** After the bubble has popped up. */
const LEAD_MS = 250;
const CUT_MS = 180;

const clips: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>('./voice/*.mp3', { eager: true, query: '?url', import: 'default' })).map(([path, url]) => [
    path.slice(path.lastIndexOf('/') + 1, -'.mp3'.length),
    url,
  ]),
);

const level = () => Math.min(1, GAME_VOLUME * GAIN * sfxScale());

/** Reads a line aloud; the returned function cuts it short. */
export function speak(line: LineId, leadMs = LEAD_MS): () => void {
  const src = clips[line];
  if (!src) return () => {};
  const a = new Audio(src);
  a.volume = level();
  let release: (() => void) | null = null;
  const unfollow = useSoundSettings.subscribe(() => {
    a.volume = level();
  });
  const over = () => {
    unfollow();
    release?.();
    release = null;
  };
  a.addEventListener('playing', () => {
    release ??= duckMusic();
  });
  a.addEventListener('ended', over);
  const lead = window.setTimeout(() => a.play().catch(over), leadMs);

  return () => {
    window.clearTimeout(lead);
    unfollow();
    if (a.paused) return over();
    const from = a.volume;
    const t0 = performance.now();
    const id = window.setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / CUT_MS);
      a.volume = from * (1 - k);
      if (k < 1) return;
      window.clearInterval(id);
      a.pause();
      over();
    }, 20);
  };
}
