// Does the game still know every Nexus Lord's abilities?
//
//   node scripts/check-lords.mjs            says which Lords' cards have changed
//   node scripts/check-lords.mjs --update   takes the cards' wording as it is now
//
// Each Lord's entry in src/engine/lordAbilities.ts was written from its card's
// text, and src/engine/lordText.ts remembers which wording that was. When a
// Lord's text changes in the Card Editor, the game leaves that Lord to be
// played by hand: read the new text, bring its entry up to date if the change
// matters, and only then run this with --update.

import { readFileSync, writeFileSync } from 'node:fs';
import { CARD_DRAFTS_SNAPSHOT } from '../src/data/cardDraftsSnapshot.ts';
import { LORD_TEXT, textKey } from '../src/engine/lordText.ts';

const FILE = new URL('../src/engine/lordText.ts', import.meta.url);
const textOf = (card) => [...(card?.nlBoxTexts ?? []), card?.rulesText ?? ''].filter(Boolean).join('\n');
const short = (card) => card.name.split(',')[0];

const now = Object.fromEntries(
  CARD_DRAFTS_SNAPSHOT.filter((c) => c.type === 'Nexus Lord').map((front) => {
    const back = CARD_DRAFTS_SNAPSHOT.find((c) => c.type === 'Nexus Lord Back' && short(c) === short(front));
    return [short(front), textKey(textOf(front), textOf(back))];
  }),
);
const changed = Object.keys(now).filter((name) => LORD_TEXT[name] !== now[name]);

if (!changed.length) {
  console.log(`All ${Object.keys(now).length} Nexus Lords match their cards.`);
} else if (process.argv.includes('--update')) {
  const lines = Object.entries(now).map(([name, key]) => `  ${name}: '${key}',`);
  const file = readFileSync(FILE, 'utf8');
  writeFileSync(FILE, file.replace(/(LORD_TEXT: Record<string, string> = \{\r?\n)[\s\S]*?(\};)/, (_, open, close) => `${open}${lines.join('\n')}\n${close}`));
  console.log(`Updated: ${changed.join(', ')}.`);
} else {
  console.log(`Changed since the game learned them, so played by hand: ${changed.join(', ')}.`);
  console.log('Compare each with its entry in src/engine/lordAbilities.ts, then run this again with --update.');
}
