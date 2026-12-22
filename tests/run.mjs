// npm test — builds the game's rules on their own, then runs every tests/*.test.mjs
// side by side. GAMES=n plays n random games per file (default 12).
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const build = await rolldown({ input: join(here, 'engine.ts'), platform: 'node', transform: { define: { 'import.meta.env': '{}' } } });
await build.write({ file: join(here, '../node_modules/.tmp/tests/engine.mjs'), format: 'esm', codeSplitting: false });

const files = readdirSync(here)
  .filter((f) => f.endsWith('.test.mjs'))
  .map((f) => join(here, f));
spawn(process.execPath, ['--test', ...files], { stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 1));
