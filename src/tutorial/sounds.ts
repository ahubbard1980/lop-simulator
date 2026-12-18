import { SFX, playSfx, preloadSfx, type Sfx } from '../audio/sfx';

// Sounds for what the tutorial does itself. The board already sounds the
// music, cards landing, draws, Focus, passing, Concentrate and Ascending;
// these fill in what's done by hand in a real game (attacks, damage,
// bonuses) and Khaz's half of the table. All made from the game's own clips.

/** A blow landing: the Ascend slam, heavier the more it hurts. */
const hit = (n: number): Sfx => ({ ...SFX.lordSlam, gain: n >= 8 ? 5 : n >= 3 ? 2.6 : 1.5, rate: n >= 3 ? 1 : 1.25 });
/** A spell striking: the Concentrate burst, quicker and brighter. */
const BLAST: Sfx = { ...SFX.concentrateBurst, rate: 1.25 };
/** +1/+1: the Chant sparkle, higher. */
const BOOST: Sfx = { ...SFX.chantPlay, rate: 1.3, gain: 2.6 };
/** A creature leaving for the Dustrealm: the slide the draws used to make (hand-drop.mp3, 80% speed). */
const LEAVES: Sfx = { src: '/audio/sfx/hand-drop.mp3', start: 0.28, end: 1, gain: 6.5, rate: 0.8 };
/** A move that isn't the one asked for. */
const REFUSED: Sfx = { ...SFX.click, rate: 0.6, gain: 0.8 };

/** Attackers declared together go one after another. */
const ATTACK_GAP_MS = 150;

export const sounds = {
  attack: (count = 1) => {
    for (let i = 0; i < count; i += 1) window.setTimeout(() => playSfx(SFX.enterPlay), i * ATTACK_GAP_MS);
  },
  block: () => playSfx(SFX.cardLand),
  hit: (n: number) => playSfx(hit(n)),
  blast: () => playSfx(BLAST),
  /** A creature leaving for the Dustrealm. */
  dies: () => playSfx(LEAVES),
  boost: () => playSfx(BOOST),
  chosen: () => playSfx(SFX.click),
  refused: () => playSfx(REFUSED),
  /** Khaz putting a card into play: the swoosh the player's own drop makes. */
  plays: () => playSfx(SFX.enterPlay),
  passes: () => playSfx(SFX.passAction),
  newTurn: () => playSfx(SFX.newTurn),
};

export function preloadTutorialSounds() {
  [SFX.lordSlam, SFX.concentrateBurst, SFX.chantPlay, SFX.enterPlay, SFX.passAction, SFX.newTurn, SFX.cardLand, SFX.click, LEAVES].forEach(preloadSfx);
}
