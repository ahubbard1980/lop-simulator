import type { MouseEvent, PointerEvent } from 'react';
import { GAME_VOLUME } from './volume';
import { sfxScale } from './settings';

// Short sound effects. Clips live in public/audio/sfx/. Each clip keeps a
// small pool of <audio> elements so quick repeat clicks overlap instead of
// cutting each other off. A sound can be one clip or several layered clips
// that start together.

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
  /**
   * Loudness against the shared game volume (1 = the same). Short sharp
   * clips sound louder than music at the same setting, so they sit lower.
   */
  gain?: number;
  /**
   * Playback speed with the pitch following it: below 1 is slower and
   * deeper (0.85 ≈ three semitones down). Default 1.
   */
  rate?: number;
}

/** One clip, or several layered and started together. */
export type Sound = Sfx | readonly Sfx[];

export const SFX = {
  // The clip swells for ~0.45s before the click; start just ahead of it.
  click: { src: '/audio/sfx/ui-click.mp3', start: 0.4, gain: 0.55 },
  // Picking a Nexus Lord (setup) or a deck (Starter Deck / My Deck lists):
  // a book set down on a table. Silent for 0.3s, then a short thump. A
  // quiet recording, lifted to the old select sound's level.
  deckSelect: { src: '/audio/sfx/select-book.mp3', start: 0.28, gain: 2 },
  // The ~8s clash that opens a match: it starts with the VS screen
  // (VsScreen.tsx) and carries on into the game. Silent for ~0.2s.
  matchIntro: { src: '/audio/sfx/match-intro.mp3', start: 0.2, single: true },
  // The Initiative dice landing (MatchFlow.tsx): the clip's last 2s of its
  // 4s, which is where the dice hit and settle. Loud, so it sits under
  // the other sounds.
  diceRoll: { src: '/audio/sfx/dice-roll.mp3', start: 2, gain: 0.5 },
  // The "Who takes the Initiative?" window opening (MatchFlow.tsx). Silent
  // for ~0.4s before the click.
  initiativeOpen: { src: '/audio/sfx/initiative-open.mp3', start: 0.42, gain: 0.55 },
  // The mouse moving onto a button in the game's windows (Initiative,
  // Mulligan, Sideboard), on Pass Action / New Turn, and on the setup
  // screen's Start Game / Deck Builder: a quick swoosh at the dice roll's
  // level. It builds for ~0.45s; starting at 0.25s puts its peak just after
  // the hover.
  hover: { src: '/audio/sfx/hover-swoosh.mp3', start: 0.25, gain: 0.5 },
  // The mouse moving onto a card on the board, and grabbing a card and
  // letting it go (Board.tsx): a quick card flick at the dice roll's level. Silent for ~0.12s, the flick at ~0.22s.
  cardHover: { src: '/audio/sfx/card-hover.mp3', start: 0.12, gain: 0.5 },
  // Clicking Pass Action (NexusLordPanel.tsx): a high sparkle that rises
  // from ~0.08s, peaks around 0.2-0.35s and trails off over ~2s. Quieter
  // than the dice clip, so it's lifted to the dice roll's loudness.
  passAction: { src: '/audio/sfx/pass-action.mp3', start: 0.08, gain: 1.5 },
  // Clicking New Turn (NexusLordPanel.tsx): a cinematic swell that hits at
  // ~0.45s and rings out over ~2.5s. Starts on the rise so the hit lands
  // just after the click. Well above the shared level and the dice roll,
  // so it reads as a moment.
  newTurn: { src: '/audio/sfx/new-turn.mp3', start: 0.25, gain: 4, single: true },
  // One card moving, played once per card: each card dealt into the
  // Mulligan window and each one dropping from it into the hand
  // (MulliganWindow.tsx), and each card drawn from the deck (Hand.tsx), as it
  // leaves the deck. A single thick, premium card (the designer's own clip):
  // a soft slide, then a crisp snap. Cut from just before the
  // slide, with the slide lifted 5x so it reads under the snap (0.38s in, as
  // the card nears the hand), peak-normalised. Bursts of 6.
  // (Before it: hand-drop.mp3, a tick and a slide, at 80% speed.)
  handDrop: { src: '/audio/sfx/card-draw-slide.wav', gain: 0.7, voices: 8 },
  // The last card of a run of several (see cardDrawSound): the same, a
  // little higher (108% speed), to round the run off.
  handDropLast: { src: '/audio/sfx/card-draw-slide.wav', gain: 0.7, rate: 1.08, voices: 8 },
  // Letting go of a card that's entering play, into the field or the
  // Leyline row (Board.tsx), in place of the release slide: a fast swoosh
  // that builds from ~0.1s to its peak at ~0.4s. Starts 0.2s in so the
  // peak lands just after the drop. A good deal louder than the dice roll.
  enterPlay: { src: '/audio/sfx/enter-play.mp3', start: 0.2, gain: 0.75 },
  // A Chant being played onto the Chants stack (ChantsZone.tsx): a magical
  // sparkle under its flight there, which ends in cardLand. It builds from
  // ~0.2s, peaks around 0.6s and is gone by ~1.5s. A quiet recording (peaks
  // ~0.12), lifted to the enter-play swoosh's loudness.
  chantPlay: { src: '/audio/sfx/chant-play.mp3', start: 0.2, gain: 3.5, single: true },
  // The five affinities' stack sounds, a little over the stack swoosh they
  // replace (about 1.6x the level they were matched at, so each reads as a
  // moment). Anything of Divinity on the stack, in place of its usual sound: a Chant or
  // a creature going on, and a trigger going on and coming off. A burst of
  // divine magic (the designer's own clip): it hits at once, peaks ~0.3s in and
  // is gone by 1.7s; a bright, quiet recording (peaks ~0.3), lifted to the
  // stack swoosh's loudness. Triggers come in quick runs, so copies overlap.
  divineCast: { src: '/audio/sfx/divine-cast.mp3', gain: 2.1, end: 1.85, fade: 0.4, voices: 3 },
  // …and anything Primal: a rush of forest and leaves (the designer's own
  // clip). It opens on 0.3s of quiet, bursts to its peak ~0.1s later and
  // trails off in a long rustle, faded out by 2s. A quiet recording (peaks
  // ~0.18), its burst lifted to the divine burst's loudness.
  primalCast: { src: '/audio/sfx/primal-cast.mp3', start: 0.28, gain: 3.5, end: 2, fade: 0.7, voices: 3 },
  // …and anything of Chaos: reality warping and twisting (the designer's own
  // clip). It swells in from 0.08s, surges at ~0.5s, and has twisted away by
  // ~2.2s. Deep and low, which reads quieter than its level, so it's turned
  // well up. (It replaced chaos-cast.mp3, a burst of chaotic magic.)
  chaosCast: { src: '/audio/sfx/chaos-spell.mp3', start: 0.06, gain: 2.4, end: 2.3, fade: 0.7, voices: 3 },
  // …and anything Arcane: a mystical shimmer (the designer's own clip), a
  // bright sparkle over a low pulse. It peaks ~0.2s in and is gone by 1.7s; a
  // quiet recording (peaks ~0.27), lifted to the divine burst's loudness.
  arcaneCast: { src: '/audio/sfx/arcane-cast.mp3', start: 0.08, gain: 2.4, end: 1.85, fade: 0.45, voices: 3 },
  // …and anything of Corruption: a burst of demonic magic (the designer's own
  // clip), a dark low swell. It peaks ~0.45s in and has faded by 2.1s. A loud,
  // full recording, brought down to the divine burst's loudness.
  corruptionCast: { src: '/audio/sfx/corruption-cast.mp3', start: 0.12, gain: 0.72, end: 2.2, fade: 0.6, voices: 3 },
  // A Corruption Chant or Enchantment resolving, in place of stackResolve: an
  // evil sound (the designer's own clip). It hits at once, swells to its peak
  // ~0.5s in and decays by 2.8s, faded from 1.8s. A loud recording, set level
  // with the Corruption stack sound.
  corruptionResolve: { src: '/audio/sfx/corruption-resolve.mp3', gain: 0.85, end: 2.6, fade: 0.8, voices: 2 },
  // …and a Divinity one: an angelic choir (the designer's own clip). It
  // sounds at once, peaks ~0.8s in and fades by 2.5s; set level with the
  // Corruption one.
  divineResolve: { src: '/audio/sfx/divine-resolve.mp3', gain: 0.95, end: 2.6, fade: 0.8, voices: 2 },
  // …and a Chaos one (the designer's own clip). It hits at full strength
  // ~0.1s in (kept, so the hit lands as the card dissolves) and decays by
  // 2.4s. A loud, bright recording, brought level with the Corruption one.
  chaosResolve: { src: '/audio/sfx/chaos-resolve.mp3', gain: 0.65, end: 2.5, fade: 0.8, voices: 2 },
  // …and an Arcane one (the designer's own clip), a low resonant swell. It
  // peaks ~0.55s in and has faded by 1.8s. A loud recording but bass-heavy
  // (low sounds read quieter), set a touch over the others' level.
  arcaneResolve: { src: '/audio/sfx/arcane-resolve.mp3', gain: 0.75, end: 2, fade: 0.6, voices: 2 },
  // The Concentrate phase opening (ConcentrateBanner.tsx), as its rune circle
  // blooms: a burst of magical energy from the first moment, swelling to its
  // peak ~0.6s in (as the circle reaches full size) and gone by ~1.5s. As loud
  // as it comes (peaks ~0.66), set a little under New Turn.
  concentrateBurst: { src: '/audio/sfx/concentrate-burst.mp3', gain: 2.5, single: true },
  // Health ticking up or down (Counter.tsx), from a click or anything else that
  // changes it: a sharp metallic tick that hits at once. A very quiet
  // recording (peaks ~0.04), lifted to the card hover's level. Voices for
  // rapid clicking.
  focusTick: { src: '/audio/sfx/focus-tick.mp3', gain: 5, voices: 6 },
  // Focus going up (Counter.tsx) — a click on +, or a Leyline Concentrated with
  // in the Concentrate phase: a soft swell of energy, 1s, rising from near
  // silence to its peak ~0.55s in (about when the Concentrate phase's bead of
  // Focus lands on the counter) and fading by the end. Peaks ~0.14, lifted to
  // sit just over the tick. Voices for rapid clicking.
  focusGain: { src: '/audio/sfx/focus-gain.mp3', gain: 1.8, voices: 4 },
  // Focus going down (Counter.tsx) — a click on −, Focus spent, or taken back
  // by Back Up in the Concentrate phase: the gain's companion swell, 1s, peak
  // ~0.47s in. Recorded ~13dB louder than the gain (peaks ~0.35), so brought
  // down — to ~3.5dB over the gain, so a loss is clearly heard.
  focusLoss: { src: '/audio/sfx/focus-loss.mp3', gain: 0.6, voices: 4 },
  // A Nexus Lord turning over to its Ascended face (LordFlip.tsx): a ~4s
  // rising choir from the first moment, held ~1.9s (the original clip's
  // sustain looped twice with crossfades, to last a second longer), so it
  // carries through the slam, then a long tail. A quiet recording (peaks ~0.31),
  // lifted a little above the enter-play swoosh.
  lordAscend: { src: '/audio/sfx/lord-ascend.wav', gain: 1.6, single: true },
  // The Ascending Lord slamming down into its slot (LordFlip.tsx, at the
  // impact): a hard thud that hits from its first moment (peaks ~0.67),
  // far above everything else: the loudest sound in the game.
  lordSlam: { src: '/audio/sfx/lord-slam.mp3', gain: 6, single: true },
  // A card touching down on the field, the Leyline row or the Chants stack, at the
  // end of its landing flight (landFlight.ts): the Nexus Lord / deck select
  // book thump, played at 75% speed (about five semitones deeper), at the
  // enter-play swoosh's loudness.
  cardLand: { src: '/audio/sfx/select-book.mp3', start: 0.28, gain: 3.5, rate: 0.75 },
  // Combat (CombatFx.tsx). Each moment has a sound of its own, all of them
  // physical — steel, wood, impact — where the stack's are magical, so the
  // two families never blur. Every clip hits from its first moment. Gains
  // bring them to the cardLand / enter-play level (clip RMS × gain ≈ 0.08),
  // the Lord hit higher, as a moment.
  // Choosing to attack (the Attack button, a creature's Attack, or dragging
  // one at the enemy): a sword swung (the designer's own clip). A quiet clip
  // (peaks ~0.19): the swing is its first 0.3s, the tail trimmed.
  attackSwing: { src: '/audio/sfx/attack-swing.mp3', gain: 3, end: 1.2, fade: 0.5 },
  // An attacker picked: one footfall of an army on the march (the designer's
  // own clip of six; this is the second, 0.55-0.88s, the cleanest, with quiet
  // either side). A quiet recording, lifted to sit a little over a click.
  marchStep: { src: '/audio/sfx/march-step.mp3', start: 0.53, end: 0.92, fade: 0.08, gain: 2 },
  // Attackers declared: a sword drawn, a bright shing over a low drum.
  attackDeclare: { src: '/audio/sfx/attack-declare.mp3', gain: 0.4, end: 0.75, fade: 0.2 },
  // Blockers declared: a wooden shield snapping up, one solid thud.
  blockBrace: { src: '/audio/sfx/block-brace.mp3', gain: 0.5, end: 0.5, fade: 0.15 },
  // Each attacker rising into its charge: a sword swung (the designer's own
  // clip). The swish builds from 0.2s, peaks ~0.4s and trails off by 1.1s;
  // set well under the impact it leads into.
  chargeSwing: { src: '/audio/sfx/charge-swing.mp3', start: 0.18, end: 1.1, fade: 0.4, gain: 1.15, voices: 4 },
  // An attacker connecting with its target, creature or Lord: a devastating
  // fantasy impact (the designer's own clip). Silent for 0.08s, then it slams
  // in with a heavy 0.5s body and rumbles down past 2s; started on the slam,
  // cut at 2s, and level with its alternate below: the loudest moment of a charge.
  attackHit: { src: '/audio/sfx/attack-hit.mp3', start: 0.07, end: 2, fade: 0.6, gain: 1.5, voices: 6 },
  // (Before it: a monstrous beast's impact.)
  // Its alternate, so blow after blow doesn't repeat (CombatFx picks between
  // them): another devastating fantasy impact, also the designer's. It hits at
  // 0.03s, pounds on with a second surge at ~0.7s, and rumbles down by ~1.9s;
  // started on the hit, left long, and set a touch above the beast impact.
  attackHit2: { src: '/audio/sfx/attack-hit-2.mp3', start: 0.02, end: 1.9, fade: 0.6, gain: 2.3, voices: 6 },
  // (Before it: steel where creatures met, and a deep blow for a Lord.)
  // Creature strikes creature: steel on steel, a sharp hit and a short ring.
  // Extra voices for several blows at once. The two impacts are the loudest
  // moment of a charge (about 1.6x where they were).
  combatClash: { src: '/audio/sfx/combat-clash.mp3', gain: 0.74, end: 0.5, fade: 0.15, voices: 6 },
  // Damage getting through to a Nexus Lord: one deep, heavy impact.
  combatHit: { src: '/audio/sfx/lord-hit.mp3', gain: 0.64, end: 0.7, fade: 0.25 },
  // A creature that fell burning away: a soft flare of fire peaking ~0.25s
  // in (as the card flashes and chars), crackle, and a dissipating breath.
  creatureDies: { src: '/audio/sfx/creature-dies.mp3', gain: 0.32, end: 1.1, fade: 0.3, voices: 3 },
  // The stack (ChantsZone.tsx). A trigger going on, and coming off as it
  // resolves: a swoosh of magic (the designer's own clip). It opens on 0.4s of
  // silence, swells to its peak at 0.78s and is gone by 1.7s — trimmed to the
  // swell, so it peaks ~0.46s after the call.
  stackSwoosh: { src: '/audio/sfx/stack-swoosh.mp3', start: 0.32, gain: 0.38, end: 1.75, fade: 0.4, voices: 3 },
  // An ability flying on lands with a crisp card snap. Its clip has a soft
  // lead-in: starting at 0.12s puts the snap 0.12s after the call, so it's
  // called that much before the landing.
  stackPlace: { src: '/audio/sfx/stack-place.mp3', start: 0.12, gain: 0.56, end: 0.45, fade: 0.1, voices: 4 },
  // An ability activated (a creature's, or a Nexus Lord's): a rune igniting,
  // a low glassy pulse, in place of a trigger's swell.
  abilityActivate: { src: '/audio/sfx/ability-activate.mp3', gain: 0.42, end: 0.85, fade: 0.25 },
  // Anything on the stack resolving: a rising swish into a warm ring.
  stackResolve: { src: '/audio/sfx/stack-resolve.mp3', gain: 1.1, end: 0.75, fade: 0.2 },
  // A card going into the deck or sideboard in the Deck Builder, or a copy
  // coming out of it (DeckBuilder.tsx): a short card placement, 0.7s, sounding from its first
  // moment and peaking at ~0.15s. Quiet (peaks ~0.19), lifted to the card
  // hover's level, which it usually follows. Extra voices so rapid adds
  // each sound.
  deckAdd: { src: '/audio/sfx/deck-add.mp3', gain: 1.2, voices: 6 },
} satisfies Record<string, Sound>;

export type SfxName = keyof typeof SFX;

const POOL = 4;
const pools = new Map<string, { els: HTMLAudioElement[]; next: number }>();

function poolFor(sfx: Sfx) {
  let pool = pools.get(sfx.src);
  if (!pool) {
    const els = Array.from({ length: sfx.single ? 1 : (sfx.voices ?? POOL) }, () => {
      const a = new Audio(sfx.src);
      a.preload = 'auto';
      return a;
    });
    pool = { els, next: 0 };
    pools.set(sfx.src, pool);
  }
  return pool;
}

/** The pending stop of a clip cut short by `end`, so a replay can cancel it. */
const stops = new Map<HTMLAudioElement, number>();

function stopAt(a: HTMLAudioElement, sfx: Sfx, volume: number) {
  window.clearInterval(stops.get(a));
  stops.delete(a);
  if (sfx.end === undefined) return;
  const fadeMs = (sfx.fade ?? 0.15) * 1000;
  const fadeFrom = (sfx.end - (sfx.start ?? 0)) * 1000 - fadeMs;
  const t0 = performance.now() + Math.max(0, fadeFrom);
  const id = window.setInterval(() => {
    const k = (performance.now() - t0) / fadeMs;
    if (k < 0) return;
    if (k >= 1) {
      a.pause();
      window.clearInterval(id);
      stops.delete(a);
      return;
    }
    a.volume = volume * (1 - k);
  }, 25);
  stops.set(a, id);
}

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
  layersOf(sound).forEach(poolFor);
}

/**
 * Plays a sound at `volume` (before the player's Master and Sound Effects
 * settings); returns its clips' <audio> elements, one per layer.
 */
export function playSfx(sound: Sound, volume = GAME_VOLUME): HTMLAudioElement[] {
  const scale = sfxScale();
  return layersOf(sound).map((sfx) => {
    const pool = poolFor(sfx);
    const a = pool.els[pool.next];
    pool.next = (pool.next + 1) % pool.els.length;
    const level = Math.min(1, volume * (sfx.gain ?? 1) * scale);
    a.volume = level;
    a.preservesPitch = false;
    a.playbackRate = sfx.rate ?? 1;
    a.currentTime = sfx.start ?? 0;
    stopAt(a, sfx, level);
    a.play().catch(() => {
      // Blocked or not loaded yet; a missed click sound isn't worth surfacing.
    });
    return a;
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
