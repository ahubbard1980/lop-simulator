import { useEffect, useRef } from 'react';
import type { GameState, PlayerId } from '../engine/types';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { type Sfx, playSfx, preloadSfx } from './sfx';

// Nexus Lord voice lines. Clips live in public/audio/voice/.

/**
 * What each Nexus Lord says as a match begins: on game 1 only (not the
 * games after it), once the player's own opening hand is settled and the
 * board is theirs. Keyed by the start of the Lord's name, so a card's
 * title ("Elowen, Verdant Mother") still matches. To give another Lord a
 * line, add the clip and a line here.
 */
export const MATCH_START_VOICES: Record<string, Sfx> = {
  Elowen: { src: '/audio/voice/elowen-match-start.mp3', gain: 2.4, single: true },
  // Quieter in its speech than Elowen's (RMS ~0.094 vs ~0.127), lifted to match.
  // All the Lords' lines sit at Ragnar's loudness (speech RMS × gain ≈ 0.3).
  Fraela: { src: '/audio/voice/fraela-match-start.mp3', gain: 3.2, single: true },
  // His line ends ~6.4s in; the laugh after it (from ~7.6s) is cut, fading
  // out over the silence before it. Well above the other Lords' lines.
  Ragnar: { src: '/audio/voice/ragnar-match-start.mp3', end: 7.45, fade: 0.3, gain: 3, single: true },
  // Speech from ~0.85s (the silent lead-in mostly skipped) to ~3.95s; its
  // speech RMS ~0.088 against Ragnar's ~0.14, lifted well above him.
  Vekk: { src: '/audio/voice/vekk-match-start.mp3', start: 0.6, gain: 7.2, single: true },
};

/**
 * What each Nexus Lord says as it Ascends: from the first moment of its
 * flip (LordFlip.tsx), over the rising choir, for whoever's Lord it is
 * (the flip plays for both players online). Elowen's line has a pause
 * ~1.2–1.4s in, right where the slam lands.
 */
export const ASCEND_VOICES: Record<string, Sfx> = {
  Elowen: { src: '/audio/voice/elowen-ascend.mp3', gain: 2.4, single: true },
  Fraela: { src: '/audio/voice/fraela-ascend.mp3', gain: 2.35, single: true },
  // A short call (~0.2–1.2s, the slam lands just after it), then the howl
  // itself (~3–5.6s) as the choir fades. Well above the other Lords' lines.
  Ragnar: { src: '/audio/voice/ragnar-ascend.mp3', gain: 2.8, single: true },
  // Speech ~0.8–4s (most of the silent lead-in skipped). Played above the
  // same volume as his intro, which, as a louder recording (speech RMS
  // ~0.2 vs ~0.088), makes it the loudest of the Lords' lines.
  Vekk: { src: '/audio/voice/vekk-ascend.mp3', start: 0.6, gain: 9, single: true },
};

/**
 * An ambience under every Ascend of an affinity's Lords, alongside the
 * choir (and the Lord's own line, if it has one), keyed by affinity.
 * Primal: a 4s gentle forest bed (birdsong, leaves). A very quiet
 * recording (peaks ~0.03), lifted to sit under the choir and the voice.
 */
export const ASCEND_AMBIENCE: Record<string, Sfx> = {
  Primal: { src: '/audio/sfx/primal-ascend-forest.mp3', gain: 10, single: true },
};

/** The ascend ambience for a Lord of `affinity`, if its affinity has one. */
export function ascendAmbienceFor(affinity: string | undefined): Sfx | undefined {
  return affinity ? ASCEND_AMBIENCE[affinity] : undefined;
}

/** After the mulligan window closes and the hand's cards have landed. */
const AFTER_MULLIGAN_MS = 700;

/** A Lord's line from `voices`, matched on the start of its name. */
export function lordVoice(voices: Record<string, Sfx>, name: string | undefined): Sfx | undefined {
  if (!name) return undefined;
  const key = Object.keys(voices).find((k) => name.startsWith(k));
  return key ? voices[key] : undefined;
}
const voiceFor = (name: string | undefined) => lordVoice(MATCH_START_VOICES, name);

/**
 * Plays the viewer's Nexus Lord's match-start line when their opening-hand
 * mulligan resolves (Keep, or a mulligan) in a match's first game. Not for
 * a client catching up on the log after a refresh.
 */
export function useLordMatchVoice(state: GameState | null, viewer: PlayerId) {
  const mulligan = state?.players[viewer]?.mulligan;
  const game = state?.match?.game ?? 1;
  const lordName = state ? Object.values(state.cards).find((c) => c.zone === 'nexusLord' && c.owner === viewer)?.name : undefined;
  const prev = useRef(mulligan);

  useEffect(() => {
    const voice = voiceFor(lordName);
    if (voice) preloadSfx(voice);
  }, [lordName]);

  useEffect(() => {
    const was = prev.current;
    prev.current = mulligan;
    if (was !== 'pending' || mulligan !== 'done' || game !== 1) return;
    const net = useMultiplayerStore.getState();
    if (net.mySeat !== null && !net.synced) return;
    const voice = voiceFor(lordName);
    if (!voice) return;
    const t = window.setTimeout(() => playSfx(voice), AFTER_MULLIGAN_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mulligan]);
}
