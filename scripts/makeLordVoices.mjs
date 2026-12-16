// Makes Nexus Lords' voice lines with ElevenLabs: each Lord below says one
// line as a match begins and one as they Ascend, in the ElevenLabs voice of
// the same name, into public/audio/voice/<lord>-<line>.mp3. A Lord with no
// voice by that name yet is skipped. (Vekk and Xalith aren't here:
// their clips were made by hand.) How loud each
// plays, and how much silence at its start is skipped, is in
// src/audio/voices.ts: set those again after a new take.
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

/** Keyed by the voice's name in ElevenLabs. */
const LORDS = {
  Lorian: {
    'match-start': '[dry, unhurried] Will it work? Yes. [deadpan] Incorrectly.',
    ascend: "[mildly surprised] Oh, that's new. [dryly pleased] The Codex is quoting me.",
  },
  Aelorian: {
    'match-start': '[composed, confident] Let them see the gap. I put it there.',
    ascend: '[shouting, commanding an army] Silverdawn! Close ranks behind them!',
  },
  Seralyth: {
    'match-start': '[slow, deliberate, cold] Look again. Your reflection moved first.',
    ascend: '[slow, cold, commanding] Step out of the ice. Take their places.',
  },
  Elowen: {
    'match-start': '[warm, dry humor] Evershine needed walls. I brought acorns.',
    ascend: '[a commanding whisper] Up, my loves. Let them hear a forest walk.',
  },
  Fraela: {
    'match-start': "[gentle, ethereal] Feel that second heartbeat? That one's mine.",
    ascend: '[tender, full of feeling] I kept a strand from everyone we lost. [rising, resolute] Now pull with me.',
  },
  Ragnar: {
    'match-start': "[gruff, boisterous] Take the banner, cub. I'll need both axes.",
    ascend: '[roaring battle cry] Highfang! Howl till our ancestors answer!',
  },
  Drazhul: {
    'match-start': "[slow, deep, menacing] Those shadows on your rooftops are my young. I'm still on the spire.",
    ascend: '[slow, barely contained fury] You took the breath from my brood. [growling] Let me give it back.',
  },
  Seris: {
    'match-start': "[warm, gentle] Walk as far as you can. I'll carry you from there.",
    ascend: '[solemn, compassionate] You who fell at Evershine… [softly] breathe.',
  },
  Curasais: {
    'match-start': '[warm, encouraging] Your first ride west? Then you ride beside me.',
    // Spelled as it sounds: "Lumoria" comes out as "Lemuria" when shouted.
    ascend: '[shouting, rallying an army] Knights of Loomoria! Stand as Aureth stood!',
  },
  Maerion: {
    'match-start': '[measured, regal] Do you remember your oath? The stars do.',
    ascend: '[commanding, absolute authority] Even the Dustrealm answers to this court.',
  },
  Valthorian: {
    'match-start': '[quiet, intimate, patient] How many times must you bleed for the same ground?',
    ascend: '[cold, persuasive] You swore to follow Gabriel. Look where he stands.',
  },
  Mirexa: {
    'match-start': '[amused, seductive] How sweet. Your blood remembers me.',
    ascend: '[low, savoring it] All those hearts… and only one pulse.',
  },
  Khaz: {
    'match-start': '[dry, deadpan] Bury them in uniform. Saves me time.',
    ascend: '[low, menacing] Every grave within earshot… [shouting a battlefield order] on your feet!',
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
  const found = (await (await ask(`/v2/voices?page_size=100&search=${encodeURIComponent(lord)}`)).json()).voices.filter((v) => v.name === lord);
  if (found.length > 1) fail(`There are ${found.length} ElevenLabs voices named "${lord}"; there should be one.`);
  if (found.length) voices[lord] = found[0].voice_id;
  else console.log(`  No ElevenLabs voice is named "${lord}" yet: skipped.`);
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
