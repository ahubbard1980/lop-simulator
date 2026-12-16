// The Card Editor's rules text, in words. It marks symbols with braces
// ({focus:2}, {exhaust}) and emphasis with asterisks, which the printed card
// draws; here they're read out so the text stands on its own and can be searched.

function words(text: string): string {
  return text
    .replace(/\*-/g, '* -')
    .replace(/\{action[a-z]*\}\s*/gi, 'Action: ')
    .replace(/\{(?:ascended|acendded)[a-z]*\}\s*/gi, 'Ascended: ')
    .replace(/\{(resonance|focus|whitefocus|ultimate):([^}]*)\}/gi, (_, kind: string, n: string) => `${n} ${kind.toLowerCase() === 'resonance' ? 'Resonance' : 'Focus'}`)
    .replace(/\{([a-z]+)(?::([^}]*))?\}/gi, (_, kind: string, n?: string) => `${kind[0].toUpperCase()}${kind.slice(1)}${n ? ` ${n}` : ''}`)
    .replace(/(Resonance|Focus|Intelligence|Leadership|Exhaust)(?=[A-Za-z])/g, '$1 ')
    .replace(/\*\s*([^*]+?)\s*\*/g, '$1')
    .replace(/ {2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}

/** A card's rules, one string per paragraph. */
export function rulesParagraphs(text: string | undefined): string[] {
  return (text ?? '')
    .split(/\n+/)
    .map(words)
    .filter(Boolean);
}

export interface RulesBlock {
  heading: string;
  text: string;
}

/** One face of a Nexus Lord: its Edict, its Ascension or Ultimate, and its standing ability, each under its name. */
export function lordRules(text: string | undefined): RulesBlock[] {
  const lines = (text ?? '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const blocks: RulesBlock[] = [];
  let waiting: string | null = null;
  for (const line of lines) {
    const cost = line.match(/^\{(focus|whitefocus|ultimate|ascension[a-z]*):([^}]*)\}\s*(.*)$/i);
    if (cost) {
      const [, kind, n, rest] = cost;
      const heading = /^ascension/i.test(kind) ? `Ascension · ${n}` : `${/^ultimate/i.test(kind) ? 'Ultimate' : 'Edict'} · ${n} Focus`;
      if (rest) blocks.push({ heading, text: words(rest) });
      else waiting = heading;
      continue;
    }
    const named = line.match(/^\*([^*]+?)\s*\*\s*[-–—]\s*(.+)$/);
    if (waiting) blocks.push({ heading: waiting, text: words(line) });
    else if (named) blocks.push({ heading: named[1], text: words(named[2]) });
    else blocks.push({ heading: 'Ability', text: words(line) });
    waiting = null;
  }
  return blocks;
}
