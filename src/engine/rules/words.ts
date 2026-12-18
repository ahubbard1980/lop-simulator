// Card text, made easy to read: one way of writing everything the cards write
// several ways. Both halves of the card reader (statics.ts, read.ts) start here.
//
//   {intelligence} / {leadership}  ->  INT / LDR
//   {resonance:2}  {focus:1}  {exhaust}  ->  R2  F1  EX
//   {ascendedarcane} (and {acenddedprimal})  ->  ASC:
//   {actionarcane}  ->  nothing: it marks an ability the cost already shows
//   *(reminder text)*  ->  nothing

export function plain(text: string): string {
  return text
    .replace(/\*?\([^)]*\)\s*\*?/g, ' ')
    .replace(/\*/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\{a[a-z]*ded[a-z]*\}/gi, ' ASC: ')
    .replace(/\{action[a-z]*\}:?/gi, ' ')
    .replace(/\{intelligence\}/gi, 'INT ')
    .replace(/\{leadership\}/gi, 'LDR ')
    .replace(/\{(?:white)?focus:(\d+)\}/gi, 'F$1 ')
    .replace(/\{resonance:(\d+)\}/gi, 'R$1 ')
    .replace(/\{exhaust\}/gi, 'EX ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\b(INT|LDR) (?=Then\b)/g, '$1. ')
    .replace(/ +([,.:;"])/g, (m, p: string) => (p === '"' ? m : p))
    .trim();
}

/** Splits at sentence ends, leaving anything in quotes whole. */
export function sentences(line: string): string[] {
  const out: string[] = [];
  let quoted = false;
  let cur = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    cur += ch;
    const ends = ch === '.' || (ch === '"' && !quoted && line[i - 1] === '.');
    // (After a quoted ability, only if a new sentence starts: "… draw a card." and "…")
    if (ends && !quoted && (i === line.length - 1 || /\s/.test(line[i + 1])) && (ch === '.' || /^\s*(?:$|[A-Z-])/.test(line.slice(i + 1)))) {
      out.push(cur.trim());
      cur = '';
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

export const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/** Affinities as card text writes them: "corrupt creatures", "a divine Knight". */
export const AFFINITY_WORDS: Record<string, string> = { divine: 'Divinity', corrupt: 'Corruption', arcane: 'Arcane', primal: 'Primal', chaotic: 'Chaos', prismatic: 'Prismatic' };
