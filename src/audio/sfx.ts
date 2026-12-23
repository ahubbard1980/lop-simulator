import type { MouseEvent, PointerEvent } from 'react';
import { dipMusic, loadClip, playClip, type Playing } from './mixer';

// Short sound effects. Clips live in public/audio/sfx/ and play through the
// game's mixing desk (mixer.ts). A sound can be one clip or several layered
// clips that start together.
//
// Levels are set by how loud each sound measures, half on full speakers and
// half on small ones with no bass, so a deep sound isn't lost on a laptop.
// Against the board's music (about -18.5 on the same scale):
//   hovers -27 to -25, clicks and card handling -23 to -18,
//   cards landing and the stack's own sounds -16 to -13,
//   a spell going on or resolving, whatever its affinity, -12,
//   a Nexus Lord's ability -6.5, a blow landing -5, an Ascending Lord +1.5.
// A new sound's gain should put it with its kind.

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
   * How many copies may overlap (default 4). Raise it for a sound that
   * fires in quick bursts, so the later ones don't cut the earlier ones off.
   */
  voices?: number;
  /** Loudness against the shared game volume (1 = as recorded). See the levels above. */
  gain?: number;
  /**
   * Playback speed with the pitch following it: below 1 is slower and
   * deeper (0.85 ≈ three semitones down). Default 1.
   */
  rate?: number;
  /**
   * How far its pitch may wander, up or down, each time it plays, in
   * semitones (its loudness wanders a decibel with it), so a sound heard
   * over and over isn't the same twice. Default: not at all.
   */
  vary?: number;
  /** How much it echoes around the board: 0 (none, the default: menus) to 1. */
  space?: number;
  /** How far the music drops under it, in decibels. Default: it doesn't. */
  dip?: number;
}

/** One clip, or several layered and started together. */
export type Sound = Sfx | readonly Sfx[];

export const SFX = {
  // The clip swells for ~0.45s before the click; start just ahead of it.
  click: { src: '/audio/sfx/ui-click.mp3', start: 0.4, gain: 0.6, vary: 0.3 },
  // Picking a Nexus Lord (setup) or a deck (Starter Deck / My Deck lists):
  // a book set down on a table. Silent for 0.3s, then a short thump.
  deckSelect: { src: '/audio/sfx/select-book.mp3', start: 0.28, gain: 4.3, vary: 0.3 },
  // The ~8s clash that opens a match: it starts with the VS screen
  // (VsScreen.tsx) and carries on into the game. Silent for ~0.2s.
  matchIntro: { src: '/audio/sfx/match-intro.mp3', start: 0.2, single: true },
  // The Initiative dice landing (MatchFlow.tsx): the clip's last 2s of its
  // 4s, which is where the dice hit and settle.
  diceRoll: { src: '/audio/sfx/dice-roll.mp3', start: 2, gain: 1.3, vary: 0.4, space: 0.15 },
  // The "Who takes the Initiative?" window opening (MatchFlow.tsx). Silent
  // for ~0.4s before the click.
  initiativeOpen: { src: '/audio/sfx/initiative-open.mp3', start: 0.42, gain: 0.63 },
  // The mouse moving onto a button in the game's windows (Initiative,
  // Mulligan, Sideboard), on Pass Action / New Turn, and on the setup
  // screen's Start Game / Deck Builder: a quick swoosh. It builds for ~0.45s; starting at 0.25s puts its peak just after
  // the hover.
  hover: { src: '/audio/sfx/hover-swoosh.mp3', start: 0.25, gain: 0.42, vary: 0.8 },
  // The mouse moving onto a card on the board, and grabbing one there and
  // letting it go (Board.tsx): a quick card flick. Silent for ~0.12s, the flick at ~0.22s.
  cardHover: { src: '/audio/sfx/card-hover.mp3', start: 0.12, gain: 1.1, vary: 1, space: 0.08 },
  // The cards in a hand: the mouse moving onto one (Board.tsx), and, fuller, each
  // card a held one is dragged past (Hand.tsx). Picking up and putting back are
  // silent, or shuffling gets too busy. The snap of the card draw sound
  // (handDrop's clip), cut short and its edge taken off: it peaks 47ms in and is
  // gone by 0.13s. Varied well over a semitone, as there can be many in a row.
  handHover: { src: '/audio/sfx/hand-card.wav', gain: 0.47, rate: 1.03, voices: 8, vary: 1.5, space: 0.07 },
  handPass: { src: '/audio/sfx/hand-card.wav', gain: 0.79, voices: 8, vary: 1.5, space: 0.07 },
  // Clicking Pass Action (NexusLordPanel.tsx): a high sparkle that rises
  // from ~0.08s, peaks around 0.2-0.35s and trails off over ~2s.
  passAction: { src: '/audio/sfx/pass-action.mp3', start: 0.08, gain: 1.9, vary: 0.3, space: 0.15 },
  // Clicking New Turn (NexusLordPanel.tsx): a cinematic swell that hits at
  // ~0.45s and rings out over ~2.5s. Starts on the rise so the hit lands
  // just after the click. Well above most, so it reads as a
  // moment.
  newTurn: { src: '/audio/sfx/new-turn.mp3', start: 0.25, gain: 4, single: true, space: 0.2, dip: 4 },
  // One card moving, played once per card: each card dealt into the
  // Mulligan window and each one dropping from it into the hand
  // (MulliganWindow.tsx), and each card drawn from the deck (Hand.tsx), as it
  // leaves the deck. A single thick, premium card (the designer's own clip):
  // a soft slide, then a crisp snap. Cut from just before the
  // slide, with the slide lifted 5x so it reads under the snap (0.38s in, as
  // the card nears the hand), peak-normalised. Bursts of 6.
  // (Before it: hand-drop.mp3, a tick and a slide, at 80% speed.)
  handDrop: { src: '/audio/sfx/card-draw-slide.wav', gain: 0.98, voices: 8, vary: 0.6, space: 0.12 },
  // The last card of a run of several (see cardDrawSound): the same, a
  // little higher (108% speed), to round the run off.
  handDropLast: { src: '/audio/sfx/card-draw-slide.wav', gain: 1.1, rate: 1.08, voices: 8, vary: 0.3, space: 0.12 },
  // Letting go of a card that's entering play, into the field or the
  // Leyline row (Board.tsx), in place of the release slide: a fast swoosh
  // that builds from ~0.1s to its peak at ~0.4s. Starts 0.2s in so the
  // peak lands just after the drop.
  enterPlay: { src: '/audio/sfx/enter-play.mp3', start: 0.2, gain: 0.99, vary: 0.5, space: 0.25 },
  // A Chant being played onto the Chants stack (ChantsZone.tsx): a magical
  // sparkle under its flight there, which ends in cardLand. It builds from
  // ~0.2s, peaks around 0.6s and is gone by ~1.5s.
  chantPlay: { src: '/audio/sfx/chant-play.mp3', start: 0.2, gain: 3.8, single: true, vary: 0.4, space: 0.4, dip: 3 },
  // The five affinities' stack sounds, all one loudness, over the stack swoosh
  // they replace, so each reads as a moment. Anything of Divinity on the stack, in place of its usual sound: a Chant or
  // a creature going on, and a trigger going on and coming off. A burst of
  // divine magic (the designer's own clip): it hits at once, peaks ~0.3s in and
  // is gone by 1.7s. Triggers come in quick runs, so copies overlap.
  divineCast: { src: '/audio/sfx/divine-cast.mp3', gain: 2, end: 1.85, fade: 0.4, voices: 3, vary: 0.5, space: 0.4, dip: 3 },
  // A Divine Nexus Lord's own ability going on the stack (its Edict, Signature,
  // Ultimate or any other it's used), in place of the Divinity sound above: the
  // designer's own clip. Silent for ~0.08s, it hits at ~0.1s and has rung out by
  // 1.2s; started on the hit, and set well over the Divinity sound: the Focus being
  // spent and the prompt's thump sound at the same moment, and would bury it.
  divineLord: { src: '/audio/sfx/divine-lord.mp3', start: 0.07, gain: 4.7, voices: 2, vary: 0.2, space: 0.35, dip: 5 },
  // …and a Corruption Nexus Lord's (the designer's own clip): a dark pulse over
  // the first second, then a double thud like a heartbeat at 1.16s and 1.46s.
  // The thuds come again at 2.1s; cut before that, as the resolve sound is due.
  corruptionLord: { src: '/audio/sfx/corruption-lord.mp3', start: 0.03, gain: 2.1, end: 2, fade: 0.3, voices: 2, vary: 0.2, space: 0.35, dip: 5 },
  // …and an Arcane Nexus Lord's (the designer's own clip): a burst that builds
  // from 0.08s, peaks at ~0.25s and has rung out by 1s. Shaped much like the
  // Divine one.
  arcaneLord: { src: '/audio/sfx/arcane-lord.mp3', start: 0.07, gain: 3, voices: 2, vary: 0.2, space: 0.35, dip: 5 },
  // …and a Primal Nexus Lord's (the designer's own clip). Nearly silent for
  // 0.25s, it bursts at 0.3s, holds to ~0.75s and has rung out by 1.4s; started
  // just ahead of the burst.
  primalLord: { src: '/audio/sfx/primal-lord.mp3', start: 0.24, gain: 3.4, voices: 2, vary: 0.2, space: 0.35, dip: 5 },
  // …and a Chaos Nexus Lord's (the designer's own clip): it bursts at once,
  // churns on to ~0.7s and has rung out by 1.4s.
  chaosLord: { src: '/audio/sfx/chaos-lord.mp3', start: 0.02, gain: 1.6, voices: 2, vary: 0.2, space: 0.35, dip: 5 },
  // …and anything Primal: a rush of forest and leaves (the designer's own clip,
  // primal-cast.mp3), with a deep, heavy stirring of the earth mixed in under it.
  // It bursts at once and trails off in a long rustle, gone by 1.7s.
  primalCast: { src: '/audio/sfx/primal-cast-deep.aac', gain: 1, voices: 3, vary: 0.5, space: 0.4, dip: 3 },
  // …and anything of Chaos: reality warping and twisting (the designer's own
  // clip). It swells in from 0.08s, surges at ~0.5s, and has twisted away by
  // ~2.2s. Deep and low. (It replaced chaos-cast.mp3, a burst of chaotic magic.)
  chaosCast: { src: '/audio/sfx/chaos-spell.mp3', start: 0.06, gain: 1.5, end: 2.3, fade: 0.7, voices: 3, vary: 0.5, space: 0.35, dip: 3 },
  // …and anything Arcane: a mystical shimmer (the designer's own clip,
  // arcane-cast.mp3), with a deep arcane pulse mixed in under it. It peaks ~0.15s
  // in and is gone by 1.7s.
  arcaneCast: { src: '/audio/sfx/arcane-cast-deep.aac', gain: 1.1, voices: 3, vary: 0.5, space: 0.4, dip: 3 },
  // …and anything of Corruption: a burst of demonic magic (the designer's own
  // clip), a dark low swell. It peaks ~0.45s in and has faded by 2.1s.
  corruptionCast: { src: '/audio/sfx/corruption-cast.mp3', start: 0.12, gain: 0.75, end: 2.2, fade: 0.6, voices: 3, vary: 0.5, space: 0.3, dip: 3 },
  // A Corruption Chant or Enchantment resolving, in place of stackResolve: an
  // evil sound (the designer's own clip). It hits at once, swells to its peak
  // ~0.5s in and decays by 2.8s, faded from 1.8s.
  corruptionResolve: { src: '/audio/sfx/corruption-resolve.mp3', gain: 0.8, end: 2.6, fade: 0.8, voices: 2, vary: 0.4, space: 0.3, dip: 3 },
  // …and a Divinity one: an angelic choir (the designer's own clip). It
  // sounds at once, peaks ~0.8s in and fades by 2.5s.
  divineResolve: { src: '/audio/sfx/divine-resolve.mp3', gain: 1, end: 2.6, fade: 0.8, voices: 2, vary: 0.3, space: 0.35, dip: 3 },
  // …and a Chaos one (the designer's own clip, drawn out to twice its length:
  // the hit as it was, the rest stretched at the same pitch with a little
  // reverb). It hits at full strength ~0.1s in (kept, so the hit lands as the
  // card dissolves) and fades away over 1.8s.
  chaosResolve: { src: '/audio/sfx/chaos-burst-long.wav', gain: 1, end: 2.3, fade: 0.5, voices: 2, vary: 0.4, space: 0.2, dip: 3 },
  // …and an Arcane one (the designer's own clip), a low resonant swell. It
  // peaks ~0.55s in and has faded by 1.8s.
  arcaneResolve: { src: '/audio/sfx/arcane-resolve.mp3', gain: 1.1, end: 2, fade: 0.6, voices: 2, vary: 0.4, space: 0.35, dip: 3 },
  // …and a Primal one (the designer's own clip), a short burst. It rises from
  // ~0.05s, peaks ~0.2s in (as the card dissolves) and has faded by 1s.
  primalResolve: { src: '/audio/sfx/primal-resolve.mp3', start: 0.05, gain: 1.3, voices: 2, vary: 0.4, space: 0.35, dip: 3 },
  // The Concentrate phase opening (ConcentrateBanner.tsx), as its rune circle
  // blooms: a burst of magical energy from the first moment, swelling to its
  // peak ~0.6s in (as the circle reaches full size) and gone by ~1.5s. Set a
  // little under New Turn.
  concentrateBurst: { src: '/audio/sfx/concentrate-burst.mp3', gain: 2.5, single: true, space: 0.25, dip: 4 },
  // Health ticking up or down (Counter.tsx), from a click or anything else that
  // changes it: a sharp metallic tick that hits at once. Voices for
  // rapid clicking.
  focusTick: { src: '/audio/sfx/focus-tick.mp3', gain: 7.8, voices: 6, vary: 0.5, space: 0.08 },
  // Focus going up (Counter.tsx) — a click on +, or a Leyline Concentrated with
  // in the Concentrate phase: a soft swell of energy, 1s, rising from near
  // silence to its peak ~0.55s in (about when the Concentrate phase's bead of
  // Focus lands on the counter) and fading by the end. Voices for rapid clicking.
  focusGain: { src: '/audio/sfx/focus-gain.mp3', gain: 2, voices: 4, vary: 0.3, space: 0.15 },
  // Focus going down (Counter.tsx) — a click on −, Focus spent, or taken back
  // by Back Up in the Concentrate phase: the gain's companion swell, 1s, peak
  // ~0.47s in. Level
  // with it.
  focusLoss: { src: '/audio/sfx/focus-loss.mp3', gain: 0.83, voices: 4, vary: 0.3, space: 0.15 },
  // A Nexus Lord turning over to its Ascended face (LordFlip.tsx): a ~4s
  // rising choir from the first moment, held ~1.9s (the original clip's
  // sustain looped twice with crossfades, to last a second longer), so it
  // carries through the slam, then a long tail.
  lordAscend: { src: '/audio/sfx/lord-ascend.wav', gain: 1.8, single: true, space: 0.25, dip: 6 },
  // The Ascending Lord slamming down into its slot (LordFlip.tsx, at the
  // impact): a hard thud that hits from its first moment (peaks ~0.67),
  // far above everything else: the loudest sound in the game.
  lordSlam: { src: '/audio/sfx/lord-slam.mp3', gain: 5.4, single: true, space: 0.35, dip: 8 },
  // A card touching down on the field, the Leyline row or the Chants stack, at the
  // end of its landing flight (landFlight.ts): the Nexus Lord / deck select
  // book thump, played at 75% speed (about five semitones deeper).
  cardLand: { src: '/audio/sfx/select-book.mp3', start: 0.28, gain: 8, rate: 0.75, vary: 0.7, space: 0.3 },
  // Combat (CombatFx.tsx). Each moment has a sound of its own, all of them
  // physical — steel, wood, impact — where the stack's are magical, so the
  // two families never blur. Every clip hits from its first moment.
  // Choosing to attack (the Attack button, a creature's Attack, or dragging
  // one at the enemy): the designer's own clip, its second half drawn out by a
  // third and given a light ring. Silent for 0.1s, then it builds to its peak
  // at ~0.3s, answers itself at ~0.62s, and rings away by ~1.4s.
  // (It replaced attack-swing.mp3, a sword swung.)
  attackReady: { src: '/audio/sfx/attack-ready-long.wav', start: 0.09, end: 1.55, fade: 0.3, gain: 1.45, vary: 0.3, space: 0.25, dip: 3 },
  // An attacker picked: one footfall of an army on the march (the designer's
  // own clip of six; this is the second, 0.55-0.88s, the cleanest, with quiet
  // either side).
  marchStep: { src: '/audio/sfx/march-step.mp3', start: 0.53, end: 0.92, fade: 0.08, gain: 3.2, vary: 0.8, space: 0.3 },
  // Attackers declared: a colossal war drum over a ground-shaking boom, a surge of
  // armor and swords drawn. It hits at once and rolls away by ~1.8s.
  attackDeclare: { src: '/audio/sfx/attack-declared.aac', gain: 1.2, vary: 0.4, space: 0.35, dip: 4 },
  // Blockers declared: a tower shield driven into the earth, one deep slam with
  // iron on it that rings through the stone, gone by ~1.3s.
  blockBrace: { src: '/audio/sfx/block-declared.aac', gain: 1.1, vary: 0.6, space: 0.35, dip: 3 },
  // Each attacker rising into its charge: a sword swung (the designer's own
  // clip). The swish builds from 0.2s, peaks ~0.4s and trails off by 1.1s;
  // set well under the impact it leads into.
  chargeSwing: { src: '/audio/sfx/charge-swing.mp3', start: 0.18, end: 1.1, fade: 0.4, gain: 1.15, voices: 4 },
  // An attacker connecting with its target, creature or Lord: a devastating
  // fantasy impact (the designer's own clip). Silent for 0.08s, then it slams
  // in with a heavy 0.5s body and rumbles down past 2s; started on the slam,
  // cut at 2s, and level with its alternates below: the loudest moment of a charge.
  attackHit: { src: '/audio/sfx/attack-hit.mp3', start: 0.07, end: 2, fade: 0.6, gain: 1.9, voices: 6, vary: 0.8, space: 0.3, dip: 5 },
  // (Before it: a monstrous beast's impact.)
  // Its alternate, so blow after blow doesn't repeat (CombatFx plays the
  // three in turn): another devastating fantasy impact, also the designer's. It hits at
  // 0.03s, pounds on with a second surge at ~0.7s, and rumbles down by ~1.9s;
  // started on the hit, left long.
  attackHit2: { src: '/audio/sfx/attack-hit-2.mp3', start: 0.02, end: 1.9, fade: 0.6, gain: 2.5, voices: 6, vary: 0.8, space: 0.3, dip: 5 },
  // A third, also the designer's: a deep, heavy slam. It rumbles up for 0.27s,
  // pounds until ~0.55s and rolls off by ~1.8s; started on the slam, so it
  // lands with the creature.
  attackHit3: { src: '/audio/sfx/attack-hit-3.mp3', start: 0.27, end: 1.9, fade: 0.6, gain: 3.9, voices: 6, vary: 0.8, space: 0.3, dip: 5 },
  // (Before these: steel where creatures met, and a deep blow for a Lord.)
  // Creature strikes creature: steel on steel, a sharp hit and a short ring.
  // Extra voices for several blows at once. The two impacts are the loudest
  // moment of a charge (about 1.6x where they were).
  combatClash: { src: '/audio/sfx/combat-clash.mp3', gain: 0.74, end: 0.5, fade: 0.15, voices: 6 },
  // Damage getting through to a Nexus Lord: one deep, heavy impact.
  combatHit: { src: '/audio/sfx/lord-hit.mp3', gain: 0.64, end: 0.7, fade: 0.25 },
  // A creature that fell burning away: a burst of dark fire (as the card flashes
  // and chars) and a body coming down, over a low drop that sinks as it crackles
  // out, gone by ~2s.
  creatureDies: { src: '/audio/sfx/creature-dying.aac', gain: 1.2, voices: 3, vary: 0.7, space: 0.35, dip: 3 },
  // The stack (ChantsZone.tsx). A trigger going on, and coming off as it
  // resolves: a swoosh of magic (the designer's own clip). It opens on 0.4s of
  // silence, swells to its peak at 0.78s and is gone by 1.7s — trimmed to the
  // swell, so it peaks ~0.46s after the call.
  stackSwoosh: { src: '/audio/sfx/stack-swoosh.mp3', start: 0.32, gain: 0.55, end: 1.75, fade: 0.4, voices: 3, vary: 0.6, space: 0.35 },
  // An ability flying on lands with a crisp card snap. Its clip has a soft
  // lead-in: starting at 0.12s puts the snap 0.12s after the call, so it's
  // called that much before the landing.
  stackPlace: { src: '/audio/sfx/stack-place.mp3', start: 0.12, gain: 1.1, end: 0.45, fade: 0.1, voices: 4, vary: 0.8, space: 0.25 },
  // An ability activated, any card's but a Nexus Lord's: a crack of lightning
  // over deep thunder. It hits at once and has rolled away by ~1.5s.
  abilityActivate: { src: '/audio/sfx/ability-activated.aac', gain: 0.7, voices: 3, vary: 0.5, space: 0.35, dip: 3 },
  // An ability resolving, any card's but a Nexus Lord's (and anything else on the
  // stack with no affinity): a shockwave lands and ripples outward, answering
  // the lightning it went on with. It peaks ~0.2s in and is gone by ~1.3s.
  stackResolve: { src: '/audio/sfx/ability-resolved.aac', gain: 1.1, voices: 3, vary: 0.5, space: 0.35, dip: 3 },
  // A card going into the deck or sideboard in the Deck Builder, or a copy
  // coming out of it (DeckBuilder.tsx): a short card placement, 0.7s, sounding from its first
  // moment and peaking at ~0.15s. Extra voices so rapid adds
  // each sound.
  deckAdd: { src: '/audio/sfx/deck-add.mp3', gain: 3.4, voices: 6, vary: 0.8 },
} satisfies Record<string, Sound>;

export type SfxName = keyof typeof SFX;

/** Copies of one clip that may overlap, unless it says otherwise. */
const COPIES = 4;
/** What's sounding, oldest first, by clip. */
const sounding = new Map<string, Playing[]>();
/** How late a sound may start and still be worth hearing, in ms: a short one, and a long one (a voice, the match's opening). */
const LATE_MS = 350;
const LONG_LATE_MS = 2500;
/** How far to the side something at the very edge of the screen sounds: 0 (the middle) to 1. */
const PAN_WIDTH = 0.5;

const layersOf = (sound: Sound): readonly Sfx[] => ('src' in sound ? [sound] : sound);

/**
 * The card draw sound for card `i` of `count` drawn together: the last of
 * a run of two or more plays a touch higher; a lone card plays as usual.
 */
export function cardDrawSound(i: number, count: number): Sound {
  return count > 1 && i === count - 1 ? SFX.handDropLast : SFX.handDrop;
}

/** Loads a sound's clips ahead of their first use so the first play isn't late. */
export function preloadSfx(sound: Sound) {
  layersOf(sound).forEach((sfx) => void loadClip(sfx.src).catch(() => {}));
}

/** Where on the screen a sound comes from: an element, its box, or how far across the page it is in pixels. None: the middle. */
export type Place = Element | { left: number; width: number } | number | null;

function panOf(at: Place | undefined): number {
  if (at === undefined || at === null) return 0;
  const box = at instanceof Element ? at.getBoundingClientRect() : at;
  const x = typeof box === 'number' ? box : box.left + box.width / 2;
  return Math.max(-1, Math.min(1, (x / window.innerWidth) * 2 - 1)) * PAN_WIDTH;
}

/**
 * Plays a sound, from `at` if it has a place on the board; returns its
 * clips, one per layer. The player's Master and Sound Effects settings are
 * applied by the desk (mixer.ts).
 */
export function playSfx(sound: Sound, at?: Place, voice = false): Playing[] {
  const pan = panOf(at);
  return layersOf(sound).map((sfx) => {
    // This clip's copies still going: the oldest makes way for one too many.
    const copies = (sounding.get(sfx.src) ?? []).filter((p) => p.playing);
    while (copies.length >= (sfx.single ? 1 : (sfx.voices ?? COPIES))) copies.shift()?.stop();
    const wander = () => (sfx.vary ? Math.random() * 2 - 1 : 0);
    const p = playClip(
      sfx.src,
      {
        start: sfx.start,
        end: sfx.end,
        fade: sfx.fade,
        gain: (sfx.gain ?? 1) * 10 ** (wander() / 20),
        rate: (sfx.rate ?? 1) * 2 ** ((wander() * (sfx.vary ?? 0)) / 12),
        pan,
        space: sfx.space,
        voice,
      },
      sfx.single ? LONG_LATE_MS : LATE_MS,
      // The music's back up by the time an effect has rung out; it stays down for the whole of a line.
      (seconds) => sfx.dip && dipMusic(sfx.dip, voice ? seconds : seconds * 0.6),
    );
    copies.push(p);
    sounding.set(sfx.src, copies);
    return p;
  });
}

/**
 * Click handler for a menu's container: plays the click sound whenever a
 * button inside it is pressed. Disabled buttons stay silent. A button can
 * ask for a different sound with data-sfx="<SfxName>", or none with "none".
 */
/** The enabled button an event target sits in, if any. */
function buttonOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const btn = target.closest<HTMLElement>('button, [role="button"]');
  if (!btn || (btn as HTMLButtonElement).disabled || btn.getAttribute('aria-disabled') === 'true') return null;
  return btn;
}

export function clickSoundFor(e: MouseEvent) {
  const btn = buttonOf(e.target);
  if (!btn) return;
  const name = btn.dataset.sfx;
  // data-sfx="none": the button's own sound plays from elsewhere.
  if (name === 'none') return;
  playSfx(name && name in SFX ? SFX[name as SfxName] : SFX.click);
}

/**
 * Pointer-over handler for a button, or a row of them: a soft click as the
 * mouse moves onto an enabled button, once per button (moving within it
 * stays quiet). Mouse only; a tap shouldn't sound it.
 */
export function hoverSoundFor(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return;
  const btn = buttonOf(e.target);
  if (!btn || btn === buttonOf(e.relatedTarget)) return;
  playSfx(SFX.hover);
}
