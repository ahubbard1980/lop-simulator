import { readSpecialClause, readSpecialEvent } from './exceptions';
import type { Cost, Effect, Filter, Num, Trigger, Who } from './parts';
import { STAT, readAmount, readCond, readCount, readFilter } from './phrases';
import { readGains } from './statics';
import { AFFINITY_WORDS, NUMBERS } from './words';

// The pieces a sentence is made of: what it does (readEffects), what sets it
// off (readTrigger) and what it costs (readCost). Every pattern here is a way
// cards are worded, never a card. read.ts puts the sentences together.

const NUM = '(X|\\d+|an?|one|two|three|four|five|that many)';
const PRONOUN = /^(?:it|them|they|each of them|that (?:creature|permanent|card|chant|spell)|the chosen (?:creature|permanent)|those (?:creatures|cards)|one of them|creatures damaged this way)$/i;

/** What comes before a sentence, which some words point back to. */
export interface Context {
  /** The last thing done was conjuring: "those Soldiers" are the ones conjured. */
  conjured: boolean;
  /** What X is. */
  x: Num | null;
}

// ---------- Who, and what's chosen ----------

function readWho(text: string, c: Context): Who | null {
  const s = text.trim();
  if (/^(?:this|itself)$/i.test(s)) return 'this';
  if (c.conjured && /^(?:it|them|they|(?:that|those|this|these) [A-Za-z]+)$/i.test(s)) return 'made';
  if (PRONOUN.test(s)) return 'it';
  if (/^enchanted creature$/i.test(s)) return 'host';
  if (/^(?:the|an|each|that|the chosen|a chosen) enemy$/i.test(s)) return 'enemy';
  const every = /^(?:each|all) (.+)$/i.exec(s);
  if (every) {
    const what = readFilter(every[1], c.x);
    return what && { every: what };
  }
  // "Soldiers you control", "other Ursari you control"
  if (/ you control$/i.test(s) && !/^(?:an?|another|up to|one|two|three|any|X|\d+)\b/i.test(s)) {
    const what = readFilter(s, c.x);
    return what && { every: what };
  }
  return null;
}

/** "up to two enemy creatures", "another creature you control", "a creature or enemy" */
function readChoice(text: string, c: Context): Extract<Effect, { do: 'choose' }> | null {
  let s = text.trim();
  if (/^one of them$/i.test(s)) return { do: 'choose', what: { kinds: ['creature'] }, n: 1, of: 'it' };
  let upTo = false;
  let n: Num | null = 1;
  let m: RegExpExecArray | null;
  if ((m = /^up to (\w+) (.+)$/i.exec(s))) {
    upTo = true;
    n = readCount(m[1], c.x);
    s = m[2];
  } else if ((m = new RegExp(`^${NUM} (.+)$`, 'i').exec(s))) {
    n = readCount(m[1], c.x);
    s = m[2];
  } else if (!/^another /i.test(s)) return null;
  if (n === null) return null;
  const what = readFilter(s, c.x);
  return what && { do: 'choose', what, n, ...(upTo ? { upTo } : {}) };
}

/** Something done to `text`: what to choose first, if it has to be, and who it's then done to. */
function target(text: string, c: Context): { first: Effect[]; who: Who } | null {
  const who = readWho(text, c);
  if (who) return { first: [], who };
  const choice = readChoice(text, c);
  return choice && { first: [choice], who: 'it' };
}

// ---------- One clause ----------

type Read = (m: RegExpExecArray, c: Context) => Effect[] | null;

const count = (word: string, c: Context): Num | null => readCount(word, c.x);
const with1 = (n: Num | null, make: (n: Num) => Effect): Effect[] | null => (n === null ? null : [make(n)]);
const counterName = (s: string) => s.replace(/^[a-z]/, (l) => l.toUpperCase());
/** The -1/-1 Mutate counter, by the one name it's kept under. */
export const MUTATE = '-1/-1 Mutate';

/** "conjure two 1/1 arcane Elf Soldiers, …": each token, and how many. */
function readConjure(list: string, c: Context): Effect[] | null {
  const out: Effect[] = [];
  for (const item of list.split(/, (?=an? |two |three )|,? and (?=an? |two |three )/)) {
    const m = /^(X|\d+|an?|one|two|three|four|five) (?:(X|\d+)\/(X|\d+) )?(?:(chaotic|corrupt|primal|arcane|divine|prismatic) )?([A-Z][\w'-]*(?: [A-Z][\w'-]*)*)(?: with (.+?))?( that is blocking that creature)?(?: under your control)?$/i.exec(item.trim());
    if (!m) return null;
    const sized = m[2] === 'X';
    // "conjure an X/X Spawn": X is its size. "conjure X 1/1 Spawns": X is how many.
    const n = count(m[1], c);
    if (n === null || (sized && c.x === null)) return null;
    const extra = m[6] ? readGains(m[6], null) : null;
    if (m[6] && !extra) return null;
    out.push({
      do: 'conjure',
      token: `${m[2] ?? 1}/${m[3] ?? 1} ${m[4] ? `${m[4].toLowerCase()} ` : ''}${m[5]}`,
      n,
      ...(sized ? { size: c.x! } : {}),
      ...(extra?.keywords.length ? { with: extra.keywords } : {}),
      ...(extra?.gives.length ? { gives: extra.gives } : {}),
      ...(m[7] ? { blocking: true } : {}),
    });
  }
  return out;
}

function hurt(n: Num | null, to: string, c: Context): Effect[] | null {
  if (n === null) return null;
  if (/^you$/i.test(to)) return [{ do: 'damageYou', n }];
  if (/^you and the chosen enemy$/i.test(to)) return [{ do: 'damageYou', n }, { do: 'damage', n, to: 'enemy' }];
  // "each creature and each enemy", "each enemy and each creature they control"
  const both = /^(each .+?) and (each .+)$/i.exec(to);
  if (both) {
    const a = readWho(both[1], c);
    const b = readWho(both[2].replace(/ they control$/i, ' controlled by an enemy'), c);
    return a && b ? [{ do: 'damage', n, to: a, also: b }] : null;
  }
  const at = target(to, c);
  return at && [...at.first, { do: 'damage', n, to: at.who }];
}

function pump(who: Who, gains: string, until: string | undefined, c: Context): Effect[] | null {
  const g = readGains(gains, c.x);
  if (!g) return null;
  return [
    {
      do: 'pump',
      who,
      attack: g.attack ?? 0,
      defense: g.defense ?? 0,
      ...(g.sign.includes(-1) ? { sign: g.sign } : {}),
      ...(g.keywords.length ? { keywords: g.keywords } : {}),
      ...(g.gives.length ? { gives: g.gives } : {}),
      ...(until && /next/.test(until) ? { until: 'nextTurn' as const } : {}),
    },
  ];
}

const UNTIL = '(?:,? until (end of turn|the next turn))?';
const YOURS: Filter = { kinds: ['creature'], side: 'yours' };

const CLAUSES: [RegExp, Read][] = [
  // "choose a creature type" is further down: it isn't a choice of cards.
  // Choosing
  [/^choose an enemy$/i, () => [{ do: 'choose', what: { kinds: ['enemy'] }, n: 1 }]],
  [/^choose (?!a creature type$|an Armament you control and attach)(.+)$/i, (m, c) => { const e = readChoice(m[1], c); return e && [e]; }],
  // Cards
  [new RegExp(`^(?:you )?draw ${NUM} cards?$`, 'i'), (m, c) => with1(count(m[1], c), (n) => ({ do: 'draw', n }))],
  [/^its controller draws a card$/i, () => [{ do: 'draw', n: 1, who: 'controller' }]],
  [new RegExp(`^discard ${NUM} cards?$`, 'i'), (m, c) => with1(count(m[1], c), (n) => ({ do: 'discard', n, who: 'you' }))],
  [new RegExp(`^they discard ${NUM} cards?$`, 'i'), (m, c) => with1(count(m[1], c), (n) => ({ do: 'discard', n, who: 'enemy' }))],
  [/^you or a chosen enemy discards a card$/i, () => [{ do: 'modes', n: 1, modes: [{ text: 'The enemy discards a card', does: [{ do: 'discard', n: 1, who: 'enemy' }] }, { text: 'You discard a card', does: [{ do: 'discard', n: 1, who: 'you' }] }] }]],
  [/^they choose X cards from their hand$/i, (_, c) => (c.x === null ? null : [{ do: 'choose', what: { kinds: ['card'], zone: 'hand' }, n: c.x, by: 'enemy', late: true }])],
  [/^they discard one of those cards at random$/i, () => [{ do: 'discard', n: 1, who: 'enemy', random: true }]],
  [new RegExp(`^mill ${NUM} cards?$`, 'i'), (m, c) => with1(count(m[1], c), (n) => ({ do: 'mill', n }))],
  [/^learn (X|\d+)$/i, (m, c) => with1(count(m[1], c), (n) => ({ do: 'learn', n }))],
  [/^search your deck for an? (.+?) and put it (?:in|into) your hand$/i, (m) => { const what = readFilter(m[1]); return what && [{ do: 'search', what, to: 'hand' }]; }],
  [/^search your deck for an? (.+?) and put it on(?:to)? the field exhausted$/i, (m) => { const what = readFilter(m[1]); return what && [{ do: 'search', what, to: 'field' }]; }],
  // Focus, life, Resonance
  [/^(?:you )?gain (X|\d+) focus$/i, (m, c) => with1(count(m[1], c), (n) => ({ do: 'focus', n }))],
  [/^(?:they|the enemy|its controller) loses? (\d+) focus$/i, (m) => [{ do: 'loseFocus', n: Number(m[1]) }]],
  [/^siphon (\d+)$/i, (m) => [{ do: 'siphon', n: Number(m[1]) }]],
  [/^(?:you )?gain (X|\d+) life$/i, (m, c) => with1(count(m[1], c), (n) => ({ do: 'life', n }))],
  [/^(?:you )?lose (\d+) life$/i, (m) => [{ do: 'loseLife', n: Number(m[1]), who: 'you' }]],
  [/^lose life equal to (.+)$/i, (m) => with1(readAmount(m[1]), (n) => ({ do: 'loseLife', n, who: 'you' }))],
  [/^(?:they|each enemy) loses? (\d+) life$/i, (m) => [{ do: 'loseLife', n: Number(m[1]), who: 'enemy' }]],
  [/^enchanted creature's controller loses (\d+) life$/i, (m) => [{ do: 'loseLife', n: Number(m[1]), who: 'controller' }]],
  [/^channel R(\d+)$/i, (m) => [{ do: 'channel', n: Number(m[1]) }]],
  [/^add (\d+) to your resonance(?: pool)?$/i, (m) => [{ do: 'channel', n: Number(m[1]) }]],
  [/^(?:until end of turn, )?increase your (INT|LDR) ?by (\d+)(?: until end of turn)?$/i, (m) => [{ do: 'stat', stat: STAT[m[1].toUpperCase()], n: Number(m[2]) }]],
  [/^you may exchange your base INT and LDR ?until end of turn$/i, () => [{ do: 'may', text: 'Exchange your base Intelligence and Leadership until end of turn', does: [{ do: 'swapStats' }] }]],
  [/^you cannot activate edicts or ultimates this turn$/i, () => [{ do: 'noEdicts' }]],
  [/^(?:that enemy|its controller|the enemy) (?:can't|cannot) gain focus (?:this turn|for the rest of this turn)$/i, () => [{ do: 'noFocus', who: 'enemy' }]],
  [/^you immediately ascend$/i, () => [{ do: 'ascend' }]],
  // Damage
  [new RegExp(`^(?:this )?inflicts? ${NUM} damage to (.+)$`, 'i'), (m, c) => hurt(count(m[1], c), m[2], c)],
  [/^(?:this )?inflicts? damage to (.+?) equal to (.+)$/i, (m, c) => hurt(readAmount(m[2]), m[1], c)],
  [/^inflict damage equal to (.+)$/i, (m, c) => hurt(readAmount(m[1]), 'it', c)],
  [/^inflict (\d+) damage$/i, (m) => [{ do: 'damage', n: Number(m[1]), to: 'it', same: true }]],
  [/^inflict (\d+) damage divided as you choose among (.+)$/i, (m, c) => {
    const e = readChoice(m[2], c);
    return e && [{ ...e, share: Number(m[1]), unit: 'damage' }, { do: 'damage', n: Number(m[1]), to: 'it', divided: true }];
  }],
  [/^you may divide this damage among up to two creatures$/i, () => [{ do: 'choose', what: { kinds: ['creature'] }, n: 2, upTo: true, share: 2, unit: 'damage' }, { do: 'damage', n: 2, to: 'it', divided: true }]],
  // Counters
  [new RegExp(`^put ${NUM} ([+-]\\d+/[+-]\\d+|[A-Z]\\w+)(?: Mutate)? counters? on (.+?)(?: for each creature that entered the field under your control this turn)?$`, 'i'), (m, c) => {
    const at = target(m[3], c);
    const n = / for each creature that entered/i.test(m[0]) ? ({ of: 'arrivals' } as const) : count(m[1], c);
    const mutate = / Mutate counters? on /i.test(m[0]) ? ' Mutate' : '';
    return at && n !== null ? [...at.first, { do: 'counter', name: counterName(m[2]) + mutate, n, on: at.who }] : null;
  }],
  [/^(.+?) gets (two|three|an?) ([+-]\d+\/[+-]\d+)(?: Mutate)? counters?$/i, (m, c) => {
    const who = readWho(m[1], c);
    return who && [{ do: 'counter', name: m[3] + (/ Mutate counters?$/i.test(m[0]) ? ' Mutate' : ''), n: NUMBERS[m[2].toLowerCase()], on: who }];
  }],
  [new RegExp(`^distribute ${NUM} (\\S+) counters among (.+)$`, 'i'), (m, c) => {
    const what = readFilter(m[3]);
    const n = count(m[1], c);
    return what && typeof n === 'number' ? [{ do: 'choose', what, n, upTo: true, share: n, unit: `${m[2]} counter` }, { do: 'counter', name: m[2], n, on: 'it', divided: true }] : null;
  }],
  [/^they put an? (\S+) counter on a creature they control of their choice$/i, (m) => [{ do: 'choose', what: { kinds: ['creature'], side: 'enemy' }, n: 1, by: 'enemy' }, { do: 'counter', name: m[1], n: 1, on: 'it' }]],
  [/^you may move a Mutate counter from one creature onto another creature$/i, () => [{ do: 'may', text: 'Move a Mutate counter from one creature onto another', does: [{ do: 'moveCounter', name: MUTATE }] }]],
  // Tokens
  [/^conjure a copy of (?:it|that creature)(?: under your control)?$/i, () => [{ do: 'copyToken' }]],
  [/^conjure those creatures with Rush$/i, () => [{ do: 'readyMade', rush: true }]],
  [/^conjure (.+)$/i, (m, c) => readConjure(m[1], c)],
  [/^(?:those|these|that|this) [A-Z]?\w+ enters? ready$/i, () => [{ do: 'readyMade' }]],
  // Moving things about
  [/^(destroy|banish|exhaust|ready|sacrifice) (.+?)( for as long as this (?:is|remains) on the field| until this leaves the field)?$/i, (m, c) => {
    const verb = m[1].toLowerCase() as 'destroy' | 'banish' | 'exhaust' | 'ready' | 'sacrifice';
    const mine = verb === 'sacrifice' && !/you control|^(?:this|it|them|those .+)$/i.test(m[2]) ? `${m[2]} you control` : m[2];
    const at = target(mine, c);
    if (!at || (m[3] && verb !== 'banish')) return null;
    return [...at.first, verb === 'banish' ? { do: verb, what: at.who, ...(m[3] ? { until: 'thisLeaves' as const } : {}) } : { do: verb, what: at.who }];
  }],
  [/^this readies$/i, () => [{ do: 'ready', what: 'this' }]],
  [/^sacrifice (it|those creatures|them) at (?:the )?end of turn$/i, (m, c) => [{ do: 'sacrificeLater', what: readWho(m[1], c)! }]],
  [/^gain control of (.+)$/i, (m, c) => { const at = target(m[1], c); return at && [...at.first, { do: 'control', what: at.who }]; }],
  [/^put it (?:in|into) your hand$/i, () => [{ do: 'toHand', what: 'it' }]],
  [/^(?:return|put) (.+?) (?:to|in|into) (?:your|its owner's) hand$/i, (m, c) => { const at = target(m[1], c); return at && [...at.first, { do: 'toHand', what: at.who }]; }],
  [/^return this from the dustrealm attached to it$/i, () => [{ do: 'toField', what: 'this', attached: true }]],
  [/^(?:return|put) (.+?) (?:to|onto|on) the field( exhausted)?(?: under (?:your|its owner's) control)?(?: with (an?|X|\w+) ([\w+/-]+) counters?(?: on it)?)?( with cost .+)?$/i, (m, c) => {
    const at = target(`${m[1]}${m[5] ?? ''}`, c);
    const n = m[3] ? count(m[3], c) : 0;
    if (!at || n === null) return null;
    return [...at.first, { do: 'toField', what: at.who, ...(m[2] ? { exhausted: true } : {}), ...(m[4] ? { counters: [counterName(m[4]), n] as [string, Num] } : {}) }];
  }],
  [/^it is an? (\d+)\/(\d+) (corrupt|divine|arcane|primal|chaotic) (\w+) in addition to its other types$/i, (m) => [{ do: 'become', size: [Number(m[1]), Number(m[2])], types: [m[4]], affinity: AFFINITY_WORDS[m[3].toLowerCase()] }]],
  // Changes for the turn
  [/^you or a chosen creature you control gains Veil until end of turn$/i, () => [{ do: 'modes', n: 1, modes: [{ text: 'A creature you control gains Veil', does: [{ do: 'choose', what: YOURS, n: 1 }, { do: 'pump', who: 'it', attack: 0, defense: 0, keywords: ['Veil'] }] }, { text: 'You gain Veil', does: [{ do: 'veilYou' }] }] }]],
  [new RegExp(`^give (it|them) ([+-][\\dX]+/[+-][\\dX]+)${UNTIL}$`, 'i'), (m, c) => pump('it', m[2], m[3], c)],
  [new RegExp(`^(.+?) (?:gets?|gains?|has|have) (.+?)${UNTIL}$`, 'i'), (m, c) => {
    const at = target(m[1], c);
    const e = at && pump(at.who, m[2], m[3], c);
    return e && [...at.first, ...e];
  }],
  [/^(.+?) loses all abilities until end of turn$/i, (m, c) => { const who = readWho(m[1], c); return who && [{ do: 'silence', who }]; }],
  [/^(.+?) loses all abilities so long as it has an? (\w+) counter on it$/i, (m, c) => { const who = readWho(m[1], c); return who && [{ do: 'silence', who, while: m[2] }]; }],
  [/^(.+?) (?:cannot|can't) block this turn$/i, (m, c) => { const who = readWho(m[1], c); return who && [{ do: 'cant', who, what: 'block' }]; }],
  [/^enchanted creature is exhausted and doesn't ready at the start of the next turn$/i, () => [{ do: 'exhaust', what: 'host' }, { do: 'cant', who: 'host', what: 'ready' }]],
  [/^it enters ready with (an?|two) ([\w+/-]+) counters? on it$/i, (m) => [{ do: 'ready', what: 'it' }, { do: 'counter', name: counterName(m[2]), n: NUMBERS[m[1].toLowerCase()], on: 'it' }]],
  [/^after your next action this turn, take one additional action$/i, () => [{ do: 'extraAction' }]],
  [/^choose a creature type$/i, () => [{ do: 'name', what: 'type' }]],
  [/^reduce their (INT|LDR) ?by \d+ for as long as this is on the field$/i, (m) => [{ do: 'name', value: STAT[m[1].toUpperCase()] }]],
  [/^the next chant you cast this turn gains Intervene 0$/i, () => [{ do: 'nextChantQuick' }]],
  [/^cast it without paying its resonance cost$/i, () => [{ do: 'castFree' }]],
  [/^choose an Armament you control and attach it to you or a creature you control without paying its Arm cost$/i, () => [{ do: 'choose', what: { kinds: ['armament'], side: 'yours' }, n: 1 }, { do: 'armIt' }]],
  // "It doesn't ready at the start of turn for as long as it has a Chain counter on it": kept as the turn starts.
  [/^it doesn't ready at the start of turn for as long as it has an? (\w+) counter on it$/i, () => []],
  // The stack
  [/^counter it unless its controller pays R(\d+)$/i, (m) => [{ do: 'counterSpell', unless: Number(m[1]) }]],
  [/^counter it$/i, () => [{ do: 'counterSpell' }]],
  // Dice
  [/^roll a d6: on a (\d)-(\d) (.+?); on a (\d)-(\d) (.+)$/i, (m, c) => {
    const a = readEffects(m[3], c);
    const b = readEffects(m[6], c);
    return a && b && [{ do: 'roll', dice: 1, table: [{ from: Number(m[1]), to: Number(m[2]), text: m[3], does: a }, { from: Number(m[4]), to: Number(m[5]), text: m[6], does: b }] }];
  }],
  [/^roll a d6$/i, () => [{ do: 'roll', dice: 1 }]],
  [/^roll (\d+)d6$/i, (m) => [{ do: 'roll', dice: Number(m[1]) }]],
  [/^roll a d6 twice and choose a result$/i, () => [{ do: 'roll', dice: 2, pick: true }]],
];

/** Everything a sentence does, one clause after another; null if any of it can't be read. */
export function readEffects(text: string, c: Context): Effect[] | null {
  const s = text.trim().replace(/^(?:then|also) /i, '').replace(/[.,;:]$/, '').trim();
  if (!s) return [];
  for (const [re, read] of CLAUSES) {
    const m = re.exec(s);
    const out = m && read(m, c);
    if (out) return out;
  }
  // The rarer mechanics (exceptions.ts).
  const special = readSpecialClause(s, (rest) => readEffects(rest, c));
  if (special) return special;
  // "Until end of turn, when …, …" and "Until end of turn, it has …": something it gains for the turn.
  const till = /^until end of turn, (.+)$/is.exec(s);
  if (till && /^when /i.test(till[1])) return readTrigger(till[1].replace(/^w/, 'W')) && [{ do: 'pump', who: 'this', attack: 0, defense: 0, gives: [`${till[1].replace(/^w/, 'W')}.`] }];
  if (till) return readEffects(`${till[1]} until end of turn`, c);
  const dying = /^if it dies this turn, (.+)$/is.exec(s);
  if (dying) return readEffects(dying[1], c) && [{ do: 'pump', who: 'it', attack: 0, defense: 0, gives: [`When this dies, ${dying[1]}.`] }];
  const may = /^you may (.+)$/i.exec(s);
  if (may) {
    const pay = /^pay (?:(\d+) life|R(\d+)|F(\d+))$/i.exec(may[1]);
    if (pay) {
      const what = pay[1] ? `${pay[1]} life` : pay[2] ? `${pay[2]} Resonance` : `${pay[3]} Focus`;
      return [{ do: 'may', text: `Pay ${what}`, does: [], ...(pay[1] ? { life: Number(pay[1]) } : pay[2] ? { resonance: Number(pay[2]) } : { focus: Number(pay[3]) }) }];
    }
    const does = readEffects(may[1], c);
    if (!does) return null;
    // "you may choose a creature and …": choosing nothing is how it's turned down.
    const [first, ...rest] = does;
    if (first?.do === 'choose') return [{ ...first, upTo: true, may: true }, ...rest];
    return [{ do: 'may', text: may[1], does }];
  }
  // Not one clause: try it as two.
  for (const j of s.matchAll(/,? and then |,? then |\. |,? and |, |; /gi)) {
    const before = s.slice(0, j.index);
    if ((before.match(/"/g)?.length ?? 0) % 2) continue;
    const a = readEffects(before, c);
    if (!a?.length) continue;
    const last = a.at(-1)!.do;
    const b = readEffects(s.slice(j.index + j[0].length), { ...c, conjured: last === 'conjure' || (c.conjured && !a.some((e) => e.do === 'choose')) });
    if (b) return [...a, ...b];
  }
  return null;
}

// ---------- What sets it off ----------

/** "When this is summoned, …": what sets it off, and the rest of the sentence. */
export function readTrigger(s: string): { when: Trigger[]; once?: boolean; rest: string } | null {
  let text = s;
  let once = false;
  const each = /^(?:once each turn, |once during each turn, )/i.exec(text);
  if (each) {
    once = true;
    text = text.slice(each[0].length).replace(/^./, (l) => l.toUpperCase());
  }
  const at = /^At the (?:start|beginning|end) of (?:the |each |your )?(turn|combat), (.+)$/is.exec(text);
  if (at) {
    const end = /^At the end/i.test(text);
    const when: Trigger = at[1].toLowerCase() === 'turn' ? { on: end ? 'turnEnd' : 'turnStart' } : { on: end ? 'combatEnd' : 'combat' };
    return { when: [when], once, rest: at[2] };
  }
  // "Once each turn, if an opponent took an action before you, gain 1 focus."
  if (once && /^If an opponent took an action before you, /i.test(text)) return { when: [{ on: 'acted' }], once, rest: text };
  const first = /^The first time (?:each turn )?(.+?)(?: each turn)?, (.+)$/is.exec(text);
  const when = /^When(?:ever)? (.+?), (.+)$/is.exec(text);
  const m = first ?? when;
  const on = m && readEvent(m[1]);
  return on ? { when: on, once: once || !!first, rest: m[2] } : null;
}

const yours = (text: string): Filter | null => readFilter(`${text} you control`);

function readEvent(e: string): Trigger[] | null {
  const special = readSpecialEvent(e);
  if (special) return special;
  let m: RegExpExecArray | null;
  if (/^(?:this is summoned|you summon this)$/i.test(e)) return [{ on: 'enter', who: 'this', summoned: true }];
  if (/^this is summoned and at the (?:start|beginning) of (?:the )?turn$/i.test(e)) return [{ on: 'enter', who: 'this', summoned: true }, { on: 'turnStart' }];
  if (/^this enters(?: the field)?$/i.test(e)) return [{ on: 'enter', who: 'this' }];
  if (/^this enters the field and at the (?:start|beginning) of the turn$/i.test(e)) return [{ on: 'enter', who: 'this' }, { on: 'turnStart' }];
  if (/^this enters or leaves the field$/i.test(e)) return [{ on: 'enter', who: 'this' }, { on: 'leave', who: 'this' }];
  if (/^this dies$/i.test(e)) return [{ on: 'die', who: 'this' }];
  if (/^enchanted creature dies$/i.test(e)) return [{ on: 'die', who: 'host' }];
  if (/^this attacks$/i.test(e)) return [{ on: 'attack', who: 'this' }];
  if ((m = /^(?:this|enchanted creature) (?:deals|inflicts) (combat )?damage to (?:an enemy|a (creature))$/i.exec(e))) return [{ on: 'damage', by: 'this', to: m[2] ? 'creature' : 'enemy', ...(m[1] ? { combat: true } : {}) }];
  if (/^damage is inflicted on an enemy$/i.test(e)) return [{ on: 'damage', by: 'anyone', to: 'enemy' }];
  if (/^an enemy creature damaged by [\w' ]+ this turn dies$/i.test(e)) return [{ on: 'die', who: { kinds: ['creature'], side: 'enemy' }, damagedByThis: true }];
  if ((m = /^(one or more |an? |another )(.+?) (dies?|attacks?)$/i.exec(e))) {
    const who = readFilter(`${/another/i.test(m[1]) ? 'another ' : ''}${m[2]}`);
    if (!who) return null;
    const many = /one or more/i.test(m[1]) ? { many: true } : {};
    return [/^die/i.test(m[3]) ? { on: 'die', who, ...many } : { on: 'attack', who, ...many }];
  }
  if (/^you gain life$/i.test(e)) return [{ on: 'life' }];
  if (/^you gain focus$/i.test(e)) return [{ on: 'focusGained' }];
  if (/^you roll one or more dice$/i.test(e)) return [{ on: 'roll' }];
  if (/^you activate an edict$/i.test(e)) return [{ on: 'edict' }];
  if (/^you learn$/i.test(e)) return [{ on: 'learn' }];
  if (/^you draw your second card(?: each turn)?$/i.test(e)) return [{ on: 'draw', nth: 2 }];
  if ((m = /^you have spent (\d+) or more focus this turn$/i.exec(e))) return [{ on: 'spent', atLeast: Number(m[1]) }];
  if (/^you spend your second focus in a turn$/i.test(e)) return [{ on: 'spent', atLeast: 2 }];
  if (/^an enemy discards a card$/i.test(e)) return [{ on: 'discard', enemy: true }];
  if (/^an enemy discards one or more cards$/i.test(e)) return [{ on: 'discard', many: true, enemy: true }];
  if ((m = /^you cast an? (.+)$/i.exec(e))) {
    const what = readFilter(m[1]);
    return what && [{ on: 'cast', what }];
  }
  if (/^an enemy creature becomes exhausted by a chant or ability you control$/i.test(e)) return [{ on: 'exhausted', what: { kinds: ['creature'], side: 'enemy' }, yours: true }];
  if (/^one or more enemy creatures become exhausted$/i.test(e)) return [{ on: 'exhausted', what: { kinds: ['creature'], side: 'enemy' } }];
  if (/^a creature is mutated$/i.test(e)) return [{ on: 'counter', name: MUTATE }];
  if ((m = /^an? (.+?) enters the field under your control$/i.exec(e))) {
    const who = yours(m[1]);
    return who && [{ on: 'enter', who }];
  }
  if ((m = /^you summon (another .+)$/i.exec(e))) {
    const who = yours(m[1]);
    return who && [{ on: 'enter', who, summoned: true }];
  }
  if ((m = /^you play an? (?:(divine|corrupt|arcane|primal|chaotic) )?leyline from your hand$/i.exec(e))) return [{ on: 'leyline', ...(m[1] ? { affinity: AFFINITY_WORDS[m[1].toLowerCase()] } : {}) }];
  if (/^your INT or LDR ?increases$/i.test(e)) return [{ on: 'statUp' }];
  return null;
}

// ---------- What it costs ----------

const COST_PART = '(?:EX|R\\d+|F\\d+|Sacrifice (?:this|an?(?:other)? [\\w ]+?)|Remove an? [\\w+/-]+ ?(?:Mutate )?counter|Banish this from your dustrealm)';
export const COST = new RegExp(`^(${COST_PART}(?:[, ]+${COST_PART})*) ?: ?`, 'i');

/** "R1, EX: …": the cost, and what it pays for. */
export function readCost(text: string): { cost: Cost; rest: string } | null {
  const m = COST.exec(text);
  if (!m) return null;
  const s = m[1];
  const cost: Cost = {};
  if (/\bEX\b/.test(s)) cost.exhaust = true;
  const r = /\bR(\d+)/.exec(s);
  if (r) cost.resonance = Number(r[1]);
  const f = /\bF(\d+)/.exec(s);
  if (f) cost.focus = Number(f[1]);
  const counter = /Remove an? ([\w+/-]+) ?(?:Mutate )?counter/i.exec(s);
  if (counter) cost.counter = counterName(counter[1]);
  if (/Banish this from your dustrealm/i.test(s)) cost.banishThis = true;
  const sac = /Sacrifice (this|an?(?:other)? [\w ]+?)(?=,|$)/i.exec(s);
  if (sac) {
    if (/^this$/i.test(sac[1])) cost.sacrifice = 'this';
    else {
      const what = readFilter(`${sac[1].replace(/^an? /i, '')}${/you control/i.test(sac[1]) ? '' : ' you control'}`);
      if (!what) return null;
      cost.sacrifice = what;
    }
  }
  return { cost, rest: text.slice(m[0].length) };
}

/** Conditions on their own, for read.ts. */
export { readCond };
