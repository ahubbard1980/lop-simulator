import { duckMusic } from '../audio/music';
import { loadClip, playClip, type Playing } from '../audio/mixer';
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

/** A line slow to load is still read if it's no later than this. */
const LATE_MS = 4000;

/** Reads a line aloud; the returned function cuts it short. */
export function speak(line: LineId, leadMs = LEAD_MS): () => void {
  const src = clips[line];
  if (!src) return () => {};
  void loadClip(src).catch(() => {});
  let voice: Playing | null = null;
  const lead = window.setTimeout(() => {
    let release: (() => void) | null = null;
    voice = playClip(src, { gain: GAIN, rate: 1, voice: true }, LATE_MS, () => (release = duckMusic()));
    voice.onEnd(() => release?.());
  }, leadMs);
  return () => {
    window.clearTimeout(lead);
    voice?.stop(CUT_MS);
  };
}
