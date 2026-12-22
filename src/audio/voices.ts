import { useEffect, useRef } from 'react';
import type { GameState, PlayerId } from '../engine/types';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { useTutorialStore } from '../tutorial/tutorialStore';
import type { Playing } from './mixer';
import { type Sfx, playSfx, preloadSfx } from './sfx';

// Nexus Lord voice lines. Clips live in public/audio/voice/. All but
// Vekk's, and Xalith's match-start and Ascend lines, are made by
// scripts/makeLordVoices.mjs.

/**
 * What each Nexus Lord says as a match begins: on game 1 only (not the
 * games after it), once the player's own opening hand is settled and the
 * board is theirs. Keyed by the start of the Lord's name, so a card's
 * title ("Elowen, Verdant Mother") still matches. To give another Lord a
 * line, add the clip and a line here.
 */
export const MATCH_START_VOICES: Record<string, Sfx> = {
  // Each 2.5-7s of speech, set to one loudness: speech RMS × gain ≈ 0.45.
  Lorian: { src: '/audio/voice/lorian-match-start.mp3', gain: 2.1, single: true },
  Aelorian: { src: '/audio/voice/aelorian-match-start.mp3', gain: 2, single: true },
  Seralyth: { src: '/audio/voice/seralyth-match-start.mp3', gain: 2.75, single: true },
  Elowen: { src: '/audio/voice/elowen-match-start.mp3', gain: 1.95, single: true },
  Fraela: { src: '/audio/voice/fraela-match-start.mp3', gain: 3.4, single: true },
  Ragnar: { src: '/audio/voice/ragnar-match-start.mp3', gain: 2.4, single: true },
  Xalith: { src: '/audio/voice/xalith-match-start.mp3', gain: 2.8, single: true },
  Drazhul: { src: '/audio/voice/drazhul-match-start.mp3', gain: 5.2, single: true },
  Seris: { src: '/audio/voice/seris-match-start.mp3', gain: 2.6, single: true },
  Curasais: { src: '/audio/voice/curasais-match-start.mp3', gain: 2.4, single: true },
  Maerion: { src: '/audio/voice/maerion-match-start.mp3', gain: 2.75, single: true },
  Valthorian: { src: '/audio/voice/valthorian-match-start.mp3', gain: 4.5, single: true },
  Mirexa: { src: '/audio/voice/mirexa-match-start.mp3', gain: 3, single: true },
  Khaz: { src: '/audio/voice/khaz-match-start.mp3', gain: 5.8, single: true },
  // Made by hand. Speech from ~0.85s (the silent lead-in mostly skipped) to
  // ~3.95s; a quiet recording (speech RMS ~0.088), lifted above the others.
  Vekk: { src: '/audio/voice/vekk-match-start.mp3', start: 0.6, gain: 7.2, single: true },
};

/**
 * What each Nexus Lord says as it Ascends: from the first moment of its
 * flip (LordFlip.tsx), over the rising choir, for whoever's Lord it is
 * (the flip plays for both players online).
 */
export const ASCEND_VOICES: Record<string, Sfx> = {
  // Each 2.5-6s, louder than their match-start lines to carry over the choir
  // and the slam: speech RMS × gain ≈ 0.6.
  Lorian: { src: '/audio/voice/lorian-ascend.mp3', gain: 4.6, single: true },
  Seralyth: { src: '/audio/voice/seralyth-ascend.mp3', gain: 3.4, single: true },
  Elowen: { src: '/audio/voice/elowen-ascend.mp3', gain: 2.6, single: true },
  Fraela: { src: '/audio/voice/fraela-ascend.mp3', gain: 3, single: true },
  Seris: { src: '/audio/voice/seris-ascend.mp3', gain: 3.9, single: true },
  Maerion: { src: '/audio/voice/maerion-ascend.mp3', gain: 2.9, single: true },
  Valthorian: { src: '/audio/voice/valthorian-ascend.mp3', gain: 4, single: true },
  Mirexa: { src: '/audio/voice/mirexa-ascend.mp3', gain: 3.4, single: true },
  // The battle cries, louder still (≈ 0.8).
  Aelorian: { src: '/audio/voice/aelorian-ascend.mp3', gain: 3.3, single: true },
  Ragnar: { src: '/audio/voice/ragnar-ascend.mp3', gain: 3.8, single: true },
  Curasais: { src: '/audio/voice/curasais-ascend.mp3', gain: 2.6, single: true },
  Khaz: { src: '/audio/voice/khaz-ascend.mp3', gain: 4.4, single: true },
  // Chaos, as loud, to carry over its surge too (ASCEND_AMBIENCE). Drazhul's
  // is a quiet recording (speech RMS ~0.07, peaks ~0.36).
  Xalith: { src: '/audio/voice/xalith-ascend.mp3', gain: 5.3, single: true },
  Drazhul: { src: '/audio/voice/drazhul-ascend.mp3', gain: 11.5, single: true },
  // Made by hand. Speech ~0.8–4s (most of the silent lead-in skipped). Played
  // above the same volume as his intro, which, as a louder recording (speech
  // RMS ~0.2 vs ~0.088), makes it the loudest of the Lords' lines.
  Vekk: { src: '/audio/voice/vekk-ascend.mp3', start: 0.6, gain: 9, single: true },
};

const abilityLine = (id: string, gain: number): Sfx => ({ src: `/audio/voice/${id}.mp3`, gain, single: true });

/**
 * What each Nexus Lord says as it uses one of its own abilities, over the
 * affinity's ability sound (ChantsZone.tsx LORD_SOUND): one of the three, at
 * random but never the one it said last. 2.3-6.6s each, with any long
 * silences in the recordings cut to ~0.45s. All set to one loudness, a
 * little over the ability sound: speech loudness × gain ≈ 0.63. Vekk's are creature noises, a growl that
 * breaks into a rattle, a long bellow and a roar, set louder still like his others.
 */
export const ABILITY_VOICES: Record<string, readonly Sfx[]> = {
  Seris: [abilityLine('seris-ability-1', 5.2), abilityLine('seris-ability-2', 3.7), abilityLine('seris-ability-3', 7.1)],
  Curasais: [abilityLine('curasais-ability-1', 3.4), abilityLine('curasais-ability-2', 2.7), abilityLine('curasais-ability-3', 3.3)],
  Maerion: [abilityLine('maerion-ability-1', 4.7), abilityLine('maerion-ability-2', 3.6), abilityLine('maerion-ability-3', 4.1)],
  Valthorian: [abilityLine('valthorian-ability-1', 4.6), abilityLine('valthorian-ability-2', 3.7), abilityLine('valthorian-ability-3', 4)],
  Mirexa: [abilityLine('mirexa-ability-1', 4), abilityLine('mirexa-ability-2', 3.7), abilityLine('mirexa-ability-3', 4.1)],
  Khaz: [abilityLine('khaz-ability-1', 5.3), abilityLine('khaz-ability-2', 4), abilityLine('khaz-ability-3', 5.2)],
  Lorian: [abilityLine('lorian-ability-1', 5.5), abilityLine('lorian-ability-2', 8.4), abilityLine('lorian-ability-3', 11)],
  Aelorian: [abilityLine('aelorian-ability-1', 3.3), abilityLine('aelorian-ability-2', 2.2), abilityLine('aelorian-ability-3', 3.7)],
  Seralyth: [abilityLine('seralyth-ability-1', 2.4), abilityLine('seralyth-ability-2', 2.5), abilityLine('seralyth-ability-3', 2.9)],
  Elowen: [abilityLine('elowen-ability-1', 2.5), abilityLine('elowen-ability-2', 2.25), abilityLine('elowen-ability-3', 2.3)],
  Fraela: [abilityLine('fraela-ability-1', 3.9), abilityLine('fraela-ability-2', 4), abilityLine('fraela-ability-3', 4.1)],
  Ragnar: [abilityLine('ragnar-ability-1', 2.8), abilityLine('ragnar-ability-2', 2.9), abilityLine('ragnar-ability-3', 3.8)],
  Vekk: [abilityLine('vekk-ability-1', 3), abilityLine('vekk-ability-2', 2.1), abilityLine('vekk-ability-3', 1.4)],
  Xalith: [abilityLine('xalith-ability-1', 3.3), abilityLine('xalith-ability-2', 4.1), abilityLine('xalith-ability-3', 3.4)],
  Drazhul: [abilityLine('drazhul-ability-1', 6.4), abilityLine('drazhul-ability-2', 7.4), abilityLine('drazhul-ability-3', 7.8)],
};

/**
 * A sound under every Ascend of an affinity's Lords, alongside the
 * choir (and the Lord's own line, if it has one), keyed by affinity.
 * Primal: a 4s gentle forest bed (birdsong, leaves). A very quiet
 * recording (peaks ~0.03), lifted to sit under the choir and the voice.
 * Chaos: a surge of chaotic magic that swells from the first moment,
 * crests at ~0.6-1s, just ahead of the slam, and is gone by ~3s. Above the
 * choir, well under the slam.
 * Corruption: a corrupted mind, creeping in and swelling to its height at
 * ~2-3s, after the slam, gone by ~4.5s. The original was very quiet (peaks
 * ~0.07), so the file itself was raised 18 dB, losslessly. Set just
 * under Chaos's surge.
 * Arcane: deep metallic magic, swelling to its height as the card slams
 * down (~1.3s, with the near-silent first 0.3s skipped), then ringing out
 * to ~4s. A quiet recording (peaks ~0.26), nearly all bass, which sounds
 * softer than it measures: hence the high gain, to sound level with the
 * other two.
 */
export const ASCEND_AMBIENCE: Record<string, Sfx> = {
  Primal: { src: '/audio/sfx/primal-ascend-forest.mp3', gain: 10, single: true },
  Chaos: { src: '/audio/sfx/chaos-ascend-surge.mp3', gain: 2, single: true },
  Corruption: { src: '/audio/sfx/corruption-ascend.mp3', start: 0.3, gain: 2.5, single: true },
  Arcane: { src: '/audio/sfx/arcane-ascend.mp3', start: 0.3, gain: 8, single: true },
};

/** The ascend ambience for a Lord of `affinity`, if its affinity has one. */
export function ascendAmbienceFor(affinity: string | undefined): Sfx | undefined {
  return affinity ? ASCEND_AMBIENCE[affinity] : undefined;
}

/** After the mulligan window closes and the hand's cards have landed. */
const AFTER_MULLIGAN_MS = 700;

/** A Lord's line (or lines) from `voices`, matched on the start of its name. */
export function lordVoice<T>(voices: Record<string, T>, name: string | undefined): T | undefined {
  if (!name) return undefined;
  const key = Object.keys(voices).find((k) => name.startsWith(k));
  return key ? voices[key] : undefined;
}
const voiceFor = (name: string | undefined) => lordVoice(MATCH_START_VOICES, name);

/** Whoever is speaking, or spoke last: the voice first, then any sounds that go with it. */
let speaker: { clips: Playing[]; rank: number } | null = null;
const speaking = () => !!speaker?.clips[0]?.playing;

/** Plays a line: the music drops a little under it. */
const say = (voice: Sfx) => playSfx({ ...voice, dip: 4 }, null, true);

/** How long until whoever is speaking has finished, in ms (0: no one is). */
export function quietIn(): number {
  return speaker?.clips[0]?.left ?? 0;
}

/**
 * Says a line. One Lord speaks at a time: a new line cuts off the last, except
 * that an ability's doesn't talk over a match-start or Ascend line. Any of a
 * Lord's lines cuts off a card's.
 */
export function speak(voice: Sfx, ability = false) {
  const rank = ability ? 1 : 2;
  if (speaker && speaking()) {
    if (rank < speaker.rank) return;
    speaker.clips.forEach((p) => p.stop(80));
  }
  speaker = { clips: say(voice), rank };
}

/**
 * A card's cue (cardCues.ts): [voice, sounds], or a wordless card's one clip.
 * While anyone is speaking, its voice is left out.
 */
export function speakCard(clips: readonly Sfx[]) {
  if (clips.length < 2) return void playSfx(clips);
  if (speaking()) return void playSfx(clips.slice(1));
  const [line, ...sounds] = clips;
  speaker = { clips: [...say(line), ...playSfx(sounds)], rank: 0 };
}

/** Which of its ability lines each Lord said last. */
const lastLine = new Map<readonly Sfx[], number>();

/**
 * One of a Lord's ability lines, never the same twice running. Picked by the ability's own id rather than a
 * roll, so both players of an online game hear the same one.
 */
export function speakAbility(name: string, id: string) {
  const lines = lordVoice(ABILITY_VOICES, name);
  if (!lines) return;
  let h = 7;
  for (const ch of id) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  const last = lastLine.get(lines);
  const fresh = lines.map((_, i) => i).filter((i) => i !== last);
  const pick = fresh[(h >>> 4) % fresh.length];
  lastLine.set(lines, pick);
  speak(lines[pick], true);
}

/** Loads the ability lines of the Lords in play ahead of their first use. */
export const preloadAbilityVoices = (name: string) => lordVoice(ABILITY_VOICES, name)?.forEach(preloadSfx);

/**
 * Plays the viewer's Nexus Lord's match-start line when their opening-hand
 * mulligan resolves (Keep, or a mulligan) in a match's first game. Not for
 * a client catching up on the log after a refresh, nor in the tutorial,
 * where Curasais is already talking (tutorial/voice.ts).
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
    if (was !== 'pending' || mulligan !== 'done' || game !== 1 || useTutorialStore.getState().active) return;
    const net = useMultiplayerStore.getState();
    if (net.mySeat !== null && !net.synced) return;
    const voice = voiceFor(lordName);
    if (!voice) return;
    const t = window.setTimeout(() => speak(voice), AFTER_MULLIGAN_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mulligan]);
}
