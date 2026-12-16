// Makes Curasais's tutorial voice clips with ElevenLabs: one MP3 per line of
// src/tutorial/lines.ts, into src/tutorial/voice/. The game picks up whatever
// clips are there; a line without one is silent. Only lines that are new or
// have changed (the words, the voice or the settings below) are made, so
// running it again after editing a line costs just that line.
//
// Usage:
//   npm run tutorial-voice -- --dry          # what would be made, and how many characters it costs
//   npm run tutorial-voice -- --only t1-01   # just the lines whose name starts with this (try the voice first)
//   npm run tutorial-voice                   # everything new or changed
//   npm run tutorial-voice -- --only t1-01 --again   # another take of a line
//
// Needs two lines in .env or .env.local (both gitignored, never commit them):
//   ELEVENLABS_API_KEY=...     # `npx -y @elevenlabs/cli@latest onboard init` signs in and puts it in .env
//   ELEVENLABS_VOICE_ID=...    # the voice's "Copy voice ID"

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINES, spoken } from '../src/tutorial/lines.ts';

const MODEL = 'eleven_multilingual_v2';
// Steadier = more even from line to line; style = more acted.
const SETTINGS = { stability: 0.55, similarity_boost: 0.8, style: 0.2, use_speaker_boost: true };

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'src', 'tutorial', 'voice');
const madePath = join(dir, 'made.json');

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const again = args.includes('--again');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : '';
if (args.includes('--only') && !only) fail('--only needs the start of a line name, like t1-01.');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function envFile(path) {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.match(/^\s*([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
  );
}

const env = { ...envFile(join(root, '.env')), ...envFile(join(root, '.env.local')), ...process.env };
const key = env.ELEVENLABS_API_KEY;
const voice = env.ELEVENLABS_VOICE_ID;

const made = existsSync(madePath) ? JSON.parse(readFileSync(madePath, 'utf8')) : {};
const ids = Object.keys(LINES);
const clip = (id) => join(dir, `${id}.mp3`);
const mark = (id) => createHash('sha256').update(JSON.stringify([voice, MODEL, SETTINGS, spoken(id)])).digest('hex').slice(0, 16);

const todo = ids.filter((id) => id.startsWith(only) && (again || !existsSync(clip(id)) || made[id] !== mark(id)));
const cost = todo.reduce((n, id) => n + spoken(id).length, 0);

if (dry) {
  todo.forEach((id) => console.log(`${id}\n  ${spoken(id)}`));
  console.log(`\n${todo.length} of ${ids.length} lines to make, ${cost} characters.`);
  process.exit(0);
}
if (only && !ids.some((id) => id.startsWith(only))) fail(`No line's name starts with "${only}".`);
const missing = [!key && 'ELEVENLABS_API_KEY', !voice && 'ELEVENLABS_VOICE_ID'].filter(Boolean);
if (missing.length) fail(`Add ${missing.join(' and ')} to .env first (see the top of this script).`);

mkdirSync(dir, { recursive: true });
console.log(`Making ${todo.length} lines, ${cost} characters.`);
for (const id of todo) {
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ text: spoken(id), model_id: MODEL, voice_settings: SETTINGS }),
  });
  if (!res.ok) fail(`${id}: ElevenLabs answered ${res.status}. ${(await res.text()).slice(0, 400)}\nThe lines made so far are kept; run this again to carry on.`);
  writeFileSync(clip(id), Buffer.from(await res.arrayBuffer()));
  made[id] = mark(id);
  // Saved as it goes, so stopping partway loses nothing.
  writeFileSync(madePath, `${JSON.stringify(made, null, 2)}\n`);
  console.log(`  ${id}`);
}

// Clips of lines that no longer exist.
for (const f of readdirSync(dir)) {
  if (f.endsWith('.mp3') && !ids.includes(f.slice(0, -4))) {
    rmSync(join(dir, f));
    delete made[f.slice(0, -4)];
    console.log(`  removed ${f}`);
  }
}
writeFileSync(madePath, `${JSON.stringify(made, null, 2)}\n`);
console.log('Done.');
