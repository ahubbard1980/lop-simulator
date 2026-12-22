import { SFX, playSfx, preloadSfx, type Sfx } from '../audio/sfx';

// The few sounds the tutorial makes itself. The game sounds everything it
// does (casting, the stack, combat, Edicts, Ascending); these are the clicks
// and drops a player makes, for Khaz's half of the table, and a refusal.

/** A move that isn't the one asked for. */
const REFUSED: Sfx = { ...SFX.click, rate: 0.6, gain: 0.8 };

export const sounds = {
  refused: () => playSfx(REFUSED),
  /** Khaz putting a Leyline into play: the swoosh the player's own drop makes. */
  plays: () => playSfx(SFX.enterPlay),
  passes: () => playSfx(SFX.passAction),
};

export function preloadTutorialSounds() {
  [SFX.enterPlay, SFX.passAction, SFX.click].forEach(preloadSfx);
}
