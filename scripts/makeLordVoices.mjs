// Makes Nexus Lords' voice lines with ElevenLabs: each Lord below says one
// line as a match begins, one as they Ascend, and one of three as they use an
// ability, in the ElevenLabs voice of the same name, into
// public/audio/voice/<lord>-<line>.mp3. A Lord with no voice by that name yet
// is skipped. (Vekk isn't here: all of his are creature noises. Nor are
// Xalith's match-start and Ascend lines: those were made by hand.) How loud each
// plays, and how much silence at its start is skipped, is in
// src/audio/voices.ts: set those again after a new take. (The ability lines
// had their long silences cut to ~0.45s after recording.)
//
// Usage:
//   npm run lord-voices -- --dry                        # what would be made
//   npm run lord-voices                                 # every clip that isn't there yet
//   npm run lord-voices -- --only khaz-ascend --again   # another take of one line
//
// Needs ELEVENLABS_API_KEY in .env or .env.local (see makeTutorialVoice.mjs).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The most expressive model. [Words in brackets] direct the delivery; they aren't spoken.
const MODEL = 'eleven_v3';
/** Said after every line: without it the model can stop before the last word has finished. */
const TAIL = ' [long pause]';
const SETTINGS = { stability: 0.5, similarity_boost: 0.8, use_speaker_boost: true };

/** Lords whose ElevenLabs voice isn't simply named after them. */
const VOICE_NAMES = { Xalith: 'Xalith2' };

/** Keyed by Lord: the name of their voice in ElevenLabs too, unless it's in VOICE_NAMES. */
const LORDS = {
  Lorian: {
    'match-start': '[dry, unhurried] Will it work? Yes. [deadpan] Incorrectly.',
    ascend: "[mildly surprised] Oh, that's new. [dryly pleased] The Codex is quoting me.",
    'ability-1': "[dry, mildly affronted] Someone's been editing the laws of magic.",
    'ability-2': "[dry, quietly triumphant] I've crossed out 'impossible.' [deadpan] Try again.",
    'ability-3': "[dry, puzzled] That's my handwriting. [quietly unsettled] I've never seen this page.",
  },
  Aelorian: {
    'match-start': '[composed, confident] Let them see the gap. I put it there.',
    ascend: '[shouting, commanding an army] Silverdawn! Close ranks behind them!',
    'ability-1': '[quiet, controlled anger] Acceptable losses? [firm] Read me their names.',
    'ability-2': "[commanding, calling out to the ranks] Lower your bows. I'm bringing both armies home.",
    'ability-3': "[commanding, calm] Hold. [quiet, confident] Give them time to realize they've lost.",
  },
  Seralyth: {
    'match-start': '[slow, deliberate, cold] Your reflection is a soulless domain.',
    ascend: '[slow, cold, commanding] Step out of the ice. Take their places.',
    'ability-1': '[slow, cold, curious] How much of you is worth keeping?',
    'ability-2': "[slow, cold, cruel amusement] Hear those cheers? They've crowned your reflection.",
    'ability-3': "[slow, cold, cruel amusement] Let's put you on ice for a while.",
  },
  Elowen: {
    'match-start': '[warm, dry humor] Evershine needed walls. I brought acorns.',
    ascend: '[a commanding whisper] Up, my loves. Let them hear a forest walk.',
    'ability-1': '[warm, dry humor] I knew that battering ram when it was a sapling.',
    'ability-2': '[commanding, powerful] Let every spear in their hands take root!',
    'ability-3': "[warm, gently scolding] Lift your boot, dear. She's trying to bloom.",
  },
  Fraela: {
    'match-start': "[gentle, ethereal] Feel that second heartbeat? That one's mine.",
    ascend: '[tender, full of feeling] I kept a strand from everyone we lost. [rising, resolute] Now pull with me.',
    'ability-1': "[gentle, tender] Give me your wrist. I've a little strength to spare.",
    'ability-2': '[tender, breathless] I asked for one heartbeat… [rising with wonder] and thousands answered.',
    'ability-3': "[tender, relieved] Your thread went slack. I thought I'd lost you.",
  },
  Ragnar: {
    'match-start': "[gruff, boisterous] Take the banner, cub. I'll need both axes.",
    ascend: '[roaring battle cry] Highfang! Howl till our ancestors answer!',
    'ability-1': '[gruff, boisterous, amused] See that scar on his jaw? He gave me its twin.',
    'ability-2': "[shouting over a battle] You lead the clans, brother. I'll break their line!",
    'ability-3': "[gruff, low, moved] I haven't heard that howl since we buried Father.",
  },
  Drazhul: {
    'match-start': "[slow, deep, menacing] Those shadows on your rooftops are my young. I'm still on the spire.",
    ascend: '[slow, barely contained fury] You took the breath from my brood. [growling] Let me give it back.',
    'ability-1': '[slow, deep, menacing] My youngest is always the last one home.',
    'ability-2': '[slow, deep, savoring it] Those wings on your tower… [growling] I taught them to fly.',
    'ability-3': "[slow, deep, menacing] I can smell your fear.",
  },
  Seris: {
    'match-start': "[warm, gentle] Walk as far as you can. I'll carry you from there.",
    ascend: '[solemn, compassionate] You who fell at Evershine… [softly] breathe.',
    'ability-1': '[warm, quietly firm] He can stand trial when he can stand.',
    'ability-2': "[solemn, pleading, radiant] Radiance, reach the ones I can't.",
    'ability-3': "[warm, quietly certain] I'd pull Gabriel out of that fire again. [softly] Even now.",
  },
  Curasais: {
    'match-start': '[warm, encouraging] Your first ride west? Then you ride beside me.',
    // Spelled as it sounds: "Lumoria" comes out as "Lemuria" when shouted.
    ascend: '[shouting, rallying an army] Knights of Loomoria! Stand as Aureth stood!',
    'ability-1': '[warm, gentle, reassuring] Here, let me buckle that. My hands shook too.',
    'ability-2': "[proud, rallying] Look back, knight. They're following you.",
    'ability-3': "[warm, gently teasing] Easy on the reins. Let her think you're brave.",
  },
  Maerion: {
    'match-start': '[measured, regal] Do you remember your oath? The stars do.',
    ascend: '[commanding, absolute authority] Even the Dustrealm answers to this court.',
    'ability-1': '[measured, judicial, cold] I know who set the fire. [grave] Who gave the order?',
    'ability-2': '[regal, absolute authority] Your Majesty, the stars have agreed to testify.',
    'ability-3': "[measured, judicial, stern] Look at her when you answer, Your Majesty.",
  },
  Valthorian: {
    'match-start': '[quiet, intimate, patient] How many times must you bleed for the same ground?',
    ascend: '[cold, persuasive] You swore to follow Gabriel. Look where he stands.',
    'ability-1': '[quiet, intimate, wistful] We sang for peace once, Seris.',
    'ability-2': '[cold, commanding, persuasive] Kneel, and every soldier here goes home.',
    'ability-3': "[quiet, intimate, faintly amused] You think I had to lie to Gabriel?",
  },
  Mirexa: {
    'match-start': '[amused, seductive] How sweet. Your blood remembers me.',
    ascend: '[low, savoring it] All those hearts… and only one pulse.',
    'ability-1': '[amused, disdainful] Regent. Such a temporary little word.',
    'ability-2': '[low, savoring it] A year from each of you… [a satisfied sigh] Ah. There I am.',
    'ability-3': "[low, seductive, savoring it] The beauty is in the sacrifice.",
  },
  Khaz: {
    'match-start': '[dry, deadpan] Bury them in uniform. Saves me time.',
    ascend: '[low, menacing] Every grave within earshot… [shouting a battlefield order] on your feet!',
    'ability-1': '[dry, bitter, low] Our king told us to hold. [deadpan] Then he ran.',
    'ability-2': "[low, menacing, triumphant] Open the gates, Your Majesty. Your army's home.",
    'ability-3': "[dry, low] I'd know that limp anywhere. [deadpan] Welcome back, Captain.",
  },
  Xalith: {
    'ability-1': '[distracted, amused, unhinged] Have we met? I do get my lives muddled.',
    'ability-2': "[dreamy, unhinged] There's a world where you win. [softly, mock regret] Oh… there it goes.",
    'ability-3': "[dreamy, fond, unhinged] Last time I died here, you held my hand.",
  },
};

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const again = args.includes('--again');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : '';

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (args.includes('--only') && !only) fail('--only needs the start of a line name, like khaz-ascend.');

function apiKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
  for (const file of ['.env.local', '.env']) {
    const path = join(root, file);
    const found = existsSync(path) && readFileSync(path, 'utf8').match(/^\s*ELEVENLABS_API_KEY\s*=\s*["']?([^"'\r\n]*?)["']?\s*$/m);
    if (found && found[1]) return found[1];
  }
  return fail('Add ELEVENLABS_API_KEY to .env first.');
}

const lines = Object.entries(LORDS).flatMap(([lord, said]) =>
  Object.entries(said).map(([line, text]) => ({ lord, text, id: `${lord.toLowerCase()}-${line}` })),
);
const clip = (id) => join(root, 'public', 'audio', 'voice', `${id}.mp3`);
const todo = lines.filter((l) => l.id.startsWith(only) && (again || !existsSync(clip(l.id))));
if (only && !lines.some((l) => l.id.startsWith(only))) fail(`No line's name starts with "${only}".`);

todo.forEach((l) => console.log(`${l.id}\n  ${l.text}`));
console.log(`${todo.length} of ${lines.length} lines to make, ${todo.reduce((n, l) => n + l.text.length, 0)} characters.`);
if (args.includes('--dry') || !todo.length) process.exit(0);

const key = apiKey();
async function ask(path, init = {}) {
  const res = await fetch(`https://api.elevenlabs.io${path}`, { ...init, headers: { 'xi-api-key': key, 'content-type': 'application/json' } });
  if (!res.ok) fail(`ElevenLabs answered ${res.status}. ${(await res.text()).slice(0, 400)}`);
  return res;
}

const voices = {};
for (const lord of new Set(todo.map((l) => l.lord))) {
  const name = VOICE_NAMES[lord] ?? lord;
  const found = (await (await ask(`/v2/voices?page_size=100&search=${encodeURIComponent(name)}`)).json()).voices.filter((v) => v.name === name);
  if (found.length > 1) fail(`There are ${found.length} ElevenLabs voices named "${name}"; there should be one.`);
  if (found.length) voices[lord] = found[0].voice_id;
  else console.log(`  No ElevenLabs voice is named "${name}" yet: skipped.`);
}
for (const l of todo.filter((l) => voices[l.lord])) {
  const res = await ask(`/v1/text-to-speech/${voices[l.lord]}?output_format=mp3_44100_128`, {
    method: 'POST',
    body: JSON.stringify({ text: l.text + TAIL, model_id: MODEL, voice_settings: SETTINGS }),
  });
  writeFileSync(clip(l.id), Buffer.from(await res.arrayBuffer()));
  console.log(`  made ${l.id}`);
}
console.log('Done.');
