import { preloadSfx, type Sfx } from './sfx';
import { quietIn, speakCard } from './voices';

// Rare and Epic cards (and the Uncommon imbued Leylines) each have a sound of
// their own, 3-4s, made to the designer's entrance-cue sheet. It plays as the
// card lands in play or, for a Chant, takes effect; as the creature is picked
// to attack; and as one of the card's abilities is used.
//
// Clips live in public/audio/cards/, named by the sheet's art IDs. A card that
// speaks has two, which start together: <id>-voice.aac and <id>-fx.aac, the
// movement and magic around the line (already ducked under it). The rest have
// one, <id>.aac. They are being made an affinity at a time; the takes to choose
// from are on scripts/cue-try/index.html on the
// dev server.

/** Cards that say a line, by name. */
export const SPOKEN_CUES: Record<string, string> = {
  "Knight of Evershine": 'divinity/c160',
  "Elaria, Gracekeeper": 'divinity/c192',
  "Gabriel, Shield of Lumoria": 'divinity/c194',
  "Djinn of Solreach": 'divinity/c197',
  "Purger of Impurity": 'divinity/c199',
  "Seraphiel, Blade of Judgement": 'divinity/c200',
  "Solreach Seraphim": 'divinity/c201',
  "Aurion, Blade of Final Oath": 'divinity/c202',
  "Herald of Final Covenant": 'divinity/c204',
  "Seris's Intercession": 'divinity/c195',
  "Eldarak, Mask of the Forgotten": 'corruption/c127',
  "Ul'Garrix, Betrayer of Seris": 'corruption/c143',
  "Deathmarshal of Khaz": 'corruption/c146',
  "Shaitan of the Veil": 'corruption/c148',
  "Vorcal, Harbinger of Ashe": 'corruption/c149',
  "Grave Giant of Umbranis": 'corruption/c150',
  "Ashroot Riftstalker": 'chaos/c067',
  "Riftfire Archmage": 'chaos/c074',
  "Ixil, Flesh Artisan": 'chaos/c085',
  "Efrit of the Scarlet Rift": 'chaos/c092',
  "Herald of the Final Rift": 'chaos/c093',
  "Varnax, Chaos Incarnation": 'chaos/c095',
  "Tyrant of the Scarlet Rift": 'chaos/c099',
  "Aelorian's Vanguard": 'arcane/c022',
  "Silverdawn Battlemage": 'arcane/c029',
  "Kareth, Warden of Eldenspire": 'arcane/c036',
  "Parallax Channeler": 'arcane/c038',
  "Varro, Silverdawn General": 'arcane/c040',
  "Axiarch of Eldavara": 'arcane/c041',
  "Marid of Eldenspire": 'arcane/c042',
  "Nireth, Living Proof": 'arcane/c043',
  "Silverdawn Skylancer": 'arcane/c045',
  "Segrist, the Reckless": 'primal/c212',
  "Borag, the Brutal": 'primal/c238',
  "Highfang Berserker": 'primal/c247',
  "Jann of the Oldgrowth": 'primal/c248',
  "Vaeloria, Harmony Ascendant": 'primal/c251',
  "Vanguard of Viridale": 'primal/c252',
  "Tecthurn, Living Mountain": 'primal/c253',
  "Gravok, the Hammer": 'primal/c254',
  "Spirit of Elowen": 'primal/c244',
  "Nexus Warden": 'prismatic/c284',
  "The Oath Cinch": 'prismatic/c282',
};

/** Cards with a wordless effect. */
export const EFFECT_CUES: Record<string, string> = {
  "Eternal Vigil of Evershine": 'divinity/c168',
  "Resonate Halo": 'divinity/c176',
  "For Lumoria!": 'divinity/c184',
  "Seris's Absolution": 'divinity/c203',
  "Dawnsong, the Golden Temple": 'divinity/c205',
  "Leyline of Benediction": 'divinity/c206',
  "Leyline of Dawnsong": 'divinity/c207',
  "Tempting Fragment": 'corruption/c111',
  "Suppression Vex": 'corruption/c134',
  "Veiled Covenant": 'corruption/c136',
  "Betrayal at Evershine": 'corruption/c137',
  "Dark Moon": 'corruption/c145',
  "Fiend of Blackmar": 'corruption/c147',
  "Miasma of the Veil": 'corruption/c151',
  "Duskfall, City of the Veil": 'corruption/c152',
  "Leyline of Hunger": 'corruption/c154',
  "Leyline of Malevolence": 'corruption/c155',
  "Vekk's Fury": 'chaos/c066',
  "Brood of Drazhul": 'chaos/c068',
  "Gambit of the Coil": 'chaos/c084',
  "Riftquake Cataclysm": 'chaos/c087',
  "The Coil Unleashed": 'chaos/c094',
  "Will of Xalith": 'chaos/c096',
  "Dravok's Spawnlord": 'chaos/c097',
  "Riftstorm Colossus": 'chaos/c098',
  "Gates of Nexivar": 'chaos/c100',
  "Leyline of Entropic Surge": 'chaos/c102',
  "Leyline of Fractured Sparks": 'chaos/c103',
  "Sigil of the Aetherheart": 'arcane/c017',
  "Spellfold": 'arcane/c020',
  "Power Drain": 'arcane/c028',
  "Infiltrate the Mind": 'arcane/c035',
  "Scripts of the Codex": 'arcane/c044',
  "The Final Equation": 'arcane/c046',
  "Eldavara Spires": 'arcane/c047',
  "Leyline of Knowledge": 'arcane/c049',
  "Leyline of Wisdom": 'arcane/c050',
  "Primal Symbiosis": 'primal/c221',
  "Banner of Elowen": 'primal/c225',
  "Totem of the Ancient Pulse": 'primal/c232',
  "Dance of Elowen": 'primal/c240',
  "Battle Cry": 'primal/c246',
  "Heart of Highfang": 'primal/c255',
  "Leyline of Bloom": 'primal/c256',
  "Leyline of Life": 'primal/c257',
  "Fractal Lens": 'prismatic/c265',
  "Hall of Echoes": 'prismatic/c266',
  "Distortion Orb": 'prismatic/c274',
  "Radiance, Shield of Seris": 'prismatic/c281',
  "Leyline of Convergence": 'prismatic/c287',
};

// Every voice was set to one loudness (0.18): × 3.5, level with the Nexus
// Lords' ability lines. The sounds around it were balanced against it.
const VOICE_GAIN = 3.5;
// The effects peak alike (0.3): × 1.5 sits between a cast sound and a blow in combat.
const EFFECT_GAIN = 1.5;
/** The few that still sound quieter than the rest, brought up to them. */
const EFFECT_LIFT: Record<string, number> = {
  'Banner of Elowen': 1.9,
  'Primal Symbiosis': 1.5,
  'Leyline of Hunger': 1.5,
  'Leyline of Benediction': 1.35,
  'Tempting Fragment': 1.35,
  'Infiltrate the Mind': 1.35,
};
/** How far the music drops under an effect, in decibels. */
const EFFECT_DIP = 4;

const clip = (file: string, gain: number, dip = 0): Sfx => ({ src: `/audio/cards/${file}.aac`, gain, single: true, dip });
const made = new Map<string, Sfx[]>();
/** The card's clips: [voice, effects], or [effect]; none if it has no cue. */
export function clipsOf(name: string): Sfx[] {
  let clips = made.get(name);
  if (!clips) {
    const said = SPOKEN_CUES[name];
    const effect = EFFECT_CUES[name];
    clips = said ? [clip(`${said}-voice`, VOICE_GAIN), clip(`${said}-fx`, VOICE_GAIN)] : effect ? [clip(effect, EFFECT_GAIN * (EFFECT_LIFT[name] ?? 1), EFFECT_DIP)] : [];
    made.set(name, clips);
  }
  return clips;
}

export const hasCue = (name: string) => name in SPOKEN_CUES || name in EFFECT_CUES;
export const speaks = (name: string) => name in SPOKEN_CUES;
/** A wordless card's one clip. */
export const effectCue = (name: string): Sfx | null => (name in EFFECT_CUES ? clipsOf(name)[0] : null);
export const preloadCue = (name: string) => clipsOf(name).forEach(preloadSfx);

/** How long a card arriving waits for whoever is speaking to finish. */
const WAIT_MS = 1800;

/**
 * Plays a card's cue. Only one voice speaks at a time, the first: a card that
 * arrives meanwhile waits for it if it's nearly done, and otherwise (or when
 * it's only being picked or used) makes its sounds without its line.
 */
export function playCue(name: string, arriving = false) {
  const clips = clipsOf(name);
  if (!clips.length) return;
  const wait = clips.length > 1 ? quietIn() : 0;
  if (arriving && wait > 0 && wait <= WAIT_MS) return void window.setTimeout(() => speakCard(clips), wait + 120);
  speakCard(clips);
}
