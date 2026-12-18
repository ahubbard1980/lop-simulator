import { freeze } from 'immer';
import type { CardInstance } from '../types';
import type { Cond, Num } from './parts';
import { readAmount, readCond } from './phrases';
import { AFFINITY_WORDS, plain, sentences } from './words';

// The always-on half of a card: who gets what, and while what is true.
//
//   Soldiers you control      get +1/+0
//   This                      gets +1/+1           if your {leadership} is 4 or greater
//   Enchanted creature        gets +2/+0 and has Swiftstrike
//   Other creatures you control   gain Protection 1
//
// Keywords a card prints at the start of a line are always-on for "this".

export interface Group {
  scope: 'this' | 'attached' | 'lord' | 'yours' | 'everyone';
  /** "soldiers", "elementals, spawns, and beasts"; empty for any creature. */
  types: string;
  /** Not the card itself. */
  others?: boolean;
  affinity?: string;
  notAffinity?: string;
  /** "with Blood counters" */
  counter?: string;
  /** "of the chosen type" */
  chosenType?: boolean;
  /** "Plant tokens": tokens only. */
  tokens?: boolean;
}

export interface Static {
  who: Group;
  while: Cond[];
  ascended: boolean;
  /** Takes the place of the one before it ("they get +2/+2 instead"). */
  instead?: boolean;
  attack?: Num;
  defense?: Num;
  sign: [number, number];
  /** "Soar", "Protection 2", "Resistance 1 Divinity" */
  keywords: string[];
  /** Abilities it gives, as a card would print them. */
  gives: string[];
  enters?: 'ready' | { counters: [string, number] };
  unblockable?: boolean;
  cannotAttack?: boolean;
  canAttack?: boolean;
  /** Damage has to be assigned to it before other blockers. */
  first?: boolean;
  /** "loses all types and abilities and becomes a 1/1 corrupt Rat" */
  silenced?: boolean;
  becomes?: { size: [number, number]; affinity?: string; type: string };
  /** It can't use abilities of its own ("is considered frozen"). */
  noAbilities?: boolean;
  /** Hunting, what's left over goes to the prey's controller. */
  huntThrough?: boolean;
  /** Once each turn, what its controller may do to a die they roll. */
  dice?: 'reroll' | 'six';
  /** "would inflict damage to a creature, prevent that damage and put that many Mutate counters instead" */
  mutates?: boolean | 'combat';
}

const KW = '(?:Soar|Reach|Rush|Steadfast|Swiftstrike|Stampede|Hunt|Absorb|Venom|Veil|Prepared|Impose|Guard|Protection \\d+|Resistance \\d+(?: to (?:Divinity|Corruption|Arcane|Primal|Chaos|an affinity of your choice))?|Resistance to (?:Divinity|Corruption|Arcane|Primal|Chaos) \\d+)';
const OWN = `(?:${KW}|Consecrate \\d+|Reassemble \\d+)`;
const OPENING = new RegExp(`^(${OWN}(?:(?:, | and |\\. ?)${OWN})*)(?=$|[.,]? *$|\\.? +(?:- )?[A-Z])`, 'i');

export const keywordName = (k: string): string => {
  const to = /^Resistance to (\w+) (\d+)$/i.exec(k);
  if (to) return `Resistance ${to[2]} ${to[1]}`;
  const chosen = /^Resistance (\d+) to an affinity of your choice$/i.exec(k);
  if (chosen) return `Resistance ${chosen[1]} chosen`;
  const one = /^(Resistance \d+) to (\w+)$/i.exec(k);
  if (one) return `${one[1]} ${one[2]}`;
  return k.replace(/^./, (c) => c.toUpperCase());
};

/** The keywords a line starts with, and whatever follows them on it. */
export function openingKeywords(line: string): { keywords: string[]; rest: string } {
  const m = OPENING.exec(line);
  if (!m) return { keywords: [], rest: line };
  return {
    keywords: m[1].split(/, | and |\. ?/i).filter(Boolean).map(keywordName),
    rest: line.slice(m[0].length).replace(/^[.,\s]+/, '').replace(/^- /, ''),
  };
}

/** Lines of a text, keeping a quoted ability whole even when it runs over several. */
export function lines(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of plain(text).split('\n')) {
    const raw = line.trim().replace(/^,\s*/, '');
    // A line broken partway through a sentence.
    if (!cur && out.length && /^[a-z]/.test(raw)) {
      out[out.length - 1] += ` ${raw}`;
      continue;
    }
    cur = cur ? `${cur}\n${raw}` : raw;
    if ((cur.match(/"/g)?.length ?? 0) % 2) continue;
    if (cur) out.push(cur);
    cur = '';
  }
  if (cur) out.push(cur);
  // "Enchanted creature has:" and the abilities it has, on the lines after it.
  const at = out.findIndex((l) => /^(?:Enchanted|Armed) creature has:$/i.test(l));
  if (at >= 0) {
    const given = out.splice(at + 1).join('\n');
    const quotes: string[] = [];
    const bare = given.replace(/"([^"]*)"/g, (_, q: string) => (quotes.push(q), '')).trim();
    out[at] = `${out[at].slice(0, -1)} ${[bare, ...quotes].filter(Boolean).map((q) => `"${q}"`).join(' and ')}`;
  }
  return out;
}

export function readGroup(text: string): Group | null {
  const s = text.trim().toLowerCase();
  if (s === 'this') return { scope: 'this', types: '' };
  if (/^(?:enchanted|armed) creature$/.test(s)) return { scope: 'attached', types: '' };
  if (s === 'armed nexus lord') return { scope: 'lord', types: '' };
  const outside = /^non-(\w+) creatures$/.exec(s);
  if (outside && AFFINITY_WORDS[outside[1]]) return { scope: 'everyone', types: '', notAffinity: AFFINITY_WORDS[outside[1]] };
  const group = /^(.+?) you control(?: (?:with (\w+) counters|(of the chosen type)))?$/.exec(s);
  if (!group) return null;
  let types = group[1].replace(/\bother\b/g, '').replace(/ tokens?\b/g, '').replace(/\s+/g, ' ').trim();
  const of = /^(divine|corrupt|arcane|primal|chaotic|prismatic) (.+)$/.exec(types);
  if (of) types = of[2];
  if (!/^[a-z', ]+$/.test(types)) return null;
  return {
    scope: 'yours',
    types: types === 'creatures' ? '' : types,
    ...(/\bother\b/.test(group[1]) ? { others: true } : {}),
    ...(of ? { affinity: AFFINITY_WORDS[of[1]] } : {}),
    ...(group[2] ? { counter: group[2] } : {}),
    ...(group[3] ? { chosenType: true } : {}),
    ...(/ tokens?\b/.test(group[1]) ? { tokens: true } : {}),
  };
}

/** "+1/+1, Stampede and "When this …"": what's in the list, or null if there's more to it than that. */
export function readGains(text: string, x: Num | null): Pick<Static, 'attack' | 'defense' | 'sign' | 'keywords' | 'gives'> | null {
  const out: Pick<Static, 'attack' | 'defense' | 'sign' | 'keywords' | 'gives'> = { sign: [1, 1], keywords: [], gives: [] };
  let bad = false;
  const left = text
    .replace(/"([^"]*)"/g, (_, q: string) => (out.gives.push(q), ' '))
    .replace(/([+-])(\d+|X)\/([+-])(\d+|X)/g, (_, s1: string, n1: string, s2: string, n2: string) => {
      const amount = (n: string): Num => {
        if (n !== 'X') return Number(n);
        if (x === null) bad = true;
        return x ?? 0;
      };
      out.attack = amount(n1);
      out.defense = amount(n2);
      out.sign = [s1 === '-' ? -1 : 1, s2 === '-' ? -1 : 1];
      return ' ';
    })
    .replace(new RegExp(`\\b${KW}\\b`, 'gi'), (k) => (out.keywords.push(keywordName(k)), ' '))
    .replace(/\b(?:and|has|have|gets?|gains?)\b|[,.:]/gi, ' ')
    .trim();
  return bad || left || (out.attack === undefined && !out.keywords.length && !out.gives.length) ? null : out;
}

const nothing = (who: Group): Static => ({ who, while: [], ascended: false, sign: [1, 1], keywords: [], gives: [] });
const THIS: Group = { scope: 'this', types: '' };

/** One sentence, if it's an always-on ability. */
export function readStatic(sentence: string, before?: Static): Static | null {
  let s = sentence.trim().replace(/\.$/, '');
  let ascended = false;
  if (/^ASC:/.test(s)) {
    ascended = true;
    s = s.replace(/^ASC:\s*/, '');
  }
  if (/^(?:When this creature would inflict damage|If a Spawn you control would inflict combat damage) to a creature, prevent that damage and put that many -1\/-1 Mutate counters on that creature instead$/i.test(s))
    return { ...nothing(/Spawn/.test(s) ? { scope: 'yours', types: 'spawns' } : THIS), ascended, mutates: /combat damage/i.test(s) ? 'combat' : true };
  if (/^That creature cannot activate abilities(?: and is considered frozen)?$/i.test(s)) return { ...nothing({ scope: 'attached', types: '' }), ascended, noAbilities: true };
  if (/^When this Hunts, excess damage that would be dealt to that creature is dealt to that creature's controller instead$/i.test(s)) return { ...nothing(THIS), ascended, huntThrough: true };
  if (/^(?:Once (?:each|during each) turn, (?:when you roll one or more dice, )?|The first time each turn you roll one or more dice, )you may reroll one of them$/i.test(s)) return { ...nothing(THIS), ascended, dice: 'reroll' };
  if (/^Once (?:each|during each) turn, you may change a dic?e result to 6$/i.test(s)) return { ...nothing(THIS), ascended, dice: 'six' };
  const opener = /^Opener - /i.test(s);
  if (opener) s = s.replace(/^Opener - /i, '');
  const conditions: Cond[] = opener ? [{ is: 'opener' }] : [];
  // "If …, this gets …" and "this gets … if …"
  const lead = /^(?:If|As long as|While|When(?= you have spent)) (.+?), (.+)$/i.exec(s);
  const lasting = !!lead && /^(?:As long as|While|When|If)/i.test(s);
  if (lead) {
    const c = readCond(lead[1]);
    if (!c) return null;
    conditions.push(...c);
    s = lead[2];
  }
  const done = (what: Partial<Static>, who: Group = THIS): Static => ({ ...nothing(who), while: conditions, ascended, ...what });
  if (/^This is unblockable$/i.test(s)) return done({ unblockable: true });
  if (/^This cannot attack$/i.test(s)) return done({ cannotAttack: true });
  if (/^This can attack$/i.test(s)) return done({ canAttack: true });
  if (/^Enemy (?:combat )?damage must be assigned to this before other blockers$/i.test(s)) return done({ first: true });
  if (/^This cannot attack, and enemy (?:combat )?damage must be assigned to this before other blockers$/i.test(s)) return done({ cannotAttack: true, first: true });
  if (/^This enters(?: the field)? ready$/i.test(s)) return done({ enters: 'ready' });
  let m: RegExpExecArray | null;
  if ((m = /^This enters with (\w+) ([\w+/-]+) counters? on it$/i.exec(s))) return done({ enters: { counters: [m[2], { one: 1, two: 2, three: 3, a: 1 }[m[1].toLowerCase()] ?? 1] } });
  if ((m = /^(Other creatures you control) enter ready$/i.exec(s))) return done({ enters: 'ready' }, readGroup(m[1])!);
  if ((m = /^Enchanted creature(?:, enchantment or relic)? loses all types and abilities and becomes an? (\d+)\/(\d+) (\w+) (\w+)$/i.exec(s)))
    return done({ silenced: true, becomes: { size: [Number(m[1]), Number(m[2])], affinity: AFFINITY_WORDS[m[3].toLowerCase()], type: m[4] } }, { scope: 'attached', types: '' });

  const verb = /^(.+?) (gets?|has|have|gains?) (.+)$/is.exec(s);
  if (!verb) return null;
  const [, subject, , gains] = verb;
  // Quotes are kept whole: only look for endings outside them.
  let rest = gains;
  const x = /,? ?where X is ([^",]+)/i.exec(rest);
  const amount = x ? readAmount(x[1]) : null;
  if (x) rest = `${rest.slice(0, x.index)}${rest.slice(x.index + x[0].length)}`.trim();
  const tail = / if ([^"]+)$/i.exec(rest);
  if (tail) {
    const c = readCond(tail[1]);
    if (!c) return null;
    conditions.push(...c);
    rest = rest.slice(0, tail.index);
  }
  const turn = /,? until end of turn$/i.exec(rest);
  if (turn) {
    // For the turn only — unless it lasts just as long as what it hangs on.
    if (!lasting || !conditions.some((c) => c.is === 'initiative' || c.is === 'focusSpent')) return null;
    rest = rest.slice(0, turn.index);
  }
  const instead = / instead$/i.test(rest);
  rest = rest.replace(/ instead$/i, '');
  const who = /^(?:they|this|it|those creatures)$/i.test(subject) && instead && before ? before.who : readGroup(subject);
  if (!who) return null;
  const gets = readGains(rest, amount);
  if (!gets) return null;
  return done({ ...gets, ...(instead ? { instead } : {}) }, who);
}

const known = new Map<string, Static[]>();

/** Every always-on ability in a card's text. */
export function staticsIn(text: string | undefined): Static[] {
  if (!text) return [];
  let out = known.get(text);
  if (out) return out;
  out = [];
  for (const line of lines(text)) {
    const bare = line.replace(/^ASC:\s*/, '');
    const { keywords, rest } = openingKeywords(bare);
    const ascended = bare !== line;
    if (keywords.length) out.push({ ...nothing(THIS), ascended, keywords: keywords.filter((k) => !/^(?:Consecrate|Reassemble)/i.test(k)) });
    let before: Static | undefined;
    for (const s of sentences(rest)) {
      // A mode, a die's face, or something that happens: not always on.
      if (/^-|^\d(?:-\d)? ?:|^(?:R\d|F\d|EX)\b/.test(s)) continue;
      const one = readStatic(ascended && !/^ASC:/.test(s) ? `ASC: ${s}` : s, before);
      if (!one) continue;
      before = one;
      out.push(one);
    }
  }
  known.set(text, freeze(out, true));
  return out;
}

/** "Vindicator of Seris' Attack is X, where X is your LDR." */
export function attackIs(card: Pick<CardInstance, 'rulesText'>): Num | null {
  const m = /\bAttack is X, where X is ([^.]+)/i.exec(plain(card.rulesText ?? ''));
  return m && readAmount(m[1]);
}
