import type { CardInstance, GameState, PlayerId } from './types';
import { affinityOf, isCreature, isMorphed, isType, lordStat } from './creatureTypes';
import { isAscended } from './keywords';

// A creature's attack and defense as they stand: printed, counters, "until
// end of turn" changes, and what's in play — the creature itself, what's
// attached to it, other permanents, and both Nexus Lords.
//
// Nothing here knows any card by name. Every always-on bonus is read off the
// card's own text as the same few parts: who gets it, how much, and while
// what is true. A new card worded like the others just works.
//
//   Soldiers you control      get +1/+0
//   This                      gets +1/+1           if your {leadership} is 4 or greater
//   Enchanted creature        gets +X/+X           where X is your {leadership}
//   Creatures you control with Blood counters   get +X/+X   where X is the number of Blood counters on that creature

const ASCENDED = /\{a[a-z]*ded[a-z]*\}/i;
const withoutReminders = (text: string) => text.replace(/\*?\([^)]*\)\*?/g, ' ');

// ---------- The parts ----------

/** A number on a card: printed, or read off the game. */
type Amount =
  | { is: 'number'; n: number }
  | { is: 'stat'; stat: 'intelligence' | 'leadership' }
  | { is: 'focusSpent' }
  /** "the number of Blood counters on that creature" */
  | { is: 'countersOnIt'; name: string };

/** What has to be true. */
type While =
  | { is: 'stat'; stat: 'intelligence' | 'leadership'; atLeast: number }
  | { is: 'life'; atLeast: number }
  | { is: 'focusSpent'; atLeast: number }
  | { is: 'initiative' }
  | { is: 'control'; what: string }
  /** The creature getting it is exhausted. */
  | { is: 'exhausted' };

interface Who {
  scope: 'this' | 'attached' | 'yours' | 'everyone';
  /** "soldiers", "elementals, spawns, and beasts"; empty for any creature. */
  types: string;
  /** Not the card itself. */
  others?: boolean;
  /** Any affinity but this one. */
  notAffinity?: string;
  /** "with Blood counters" */
  counter?: string;
}

interface Bonus {
  who: Who;
  attack: Amount;
  defense: Amount;
  sign: [number, number];
  while: While[];
  /** Takes the place of the bonus before it ("they get +2/+2 instead"). */
  instead?: boolean;
  ascended: boolean;
}

// ---------- Reading them off a card ----------

/** Affinities as card text writes them: "corrupt creatures", "a divine Knight". */
const AFFINITY_WORDS: Record<string, string> = { divine: 'Divinity', corrupt: 'Corruption', arcane: 'Arcane', primal: 'Primal', chaotic: 'Chaos', prismatic: 'Prismatic' };

function readWho(text: string): Who | null {
  const s = text.trim().toLowerCase();
  if (s === 'this') return { scope: 'this', types: '' };
  if (/^(?:enchanted|armed) creature$/.test(s)) return { scope: 'attached', types: '' };
  const outside = /^non-(\w+) creatures$/.exec(s);
  if (outside && AFFINITY_WORDS[outside[1]]) return { scope: 'everyone', types: '', notAffinity: AFFINITY_WORDS[outside[1]] };
  const group = /^(.+?) you control(?: with (\w+) counters)?$/.exec(s);
  if (!group) return null;
  const types = group[1].replace(/\bother\b/g, '').replace(/\s+/g, ' ').trim();
  // "Illusions and other Runari": the card itself is never an Illusion.
  return { scope: 'yours', types: types === 'creatures' ? '' : types, others: /\bother\b/.test(group[1]), counter: group[2] };
}

function readAmount(text: string): Amount | null {
  const stat = /^your \{(intelligence|leadership)\}$/i.exec(text.trim());
  if (stat) return { is: 'stat', stat: stat[1].toLowerCase() as 'intelligence' | 'leadership' };
  if (/^the amount of focus you spent this turn$/i.test(text.trim())) return { is: 'focusSpent' };
  const on = /^the number of (\w+) counters on that creature$/i.exec(text.trim());
  return on ? { is: 'countersOnIt', name: on[1] } : null;
}

function readWhile(text: string): While[] | null {
  const out: While[] = [];
  for (const part of text.trim().split(/\s+and\s+(?=those|your|you )/i)) {
    let m: RegExpExecArray | null;
    if ((m = /^your \{(intelligence|leadership)\} ?is (\d+) or greater$/i.exec(part))) out.push({ is: 'stat', stat: m[1].toLowerCase() as 'leadership', atLeast: Number(m[2]) });
    else if ((m = /^you have (\d+) or more life$/i.exec(part))) out.push({ is: 'life', atLeast: Number(m[1]) });
    else if ((m = /^you have spent (\d+) or more focus this turn$/i.exec(part))) out.push({ is: 'focusSpent', atLeast: Number(m[1]) });
    else if (/^you have initiative$/i.test(part)) out.push({ is: 'initiative' });
    else if (/^those creatures are exhausted$/i.test(part)) out.push({ is: 'exhausted' });
    else if ((m = /^you control an? (\w+)$/i.exec(part))) out.push({ is: 'control', what: m[1].toLowerCase() });
    else return null;
  }
  return out;
}

const read = new Map<string, Bonus[]>();

/** The always-on bonuses in a card's text. */
export function bonusesIn(text: string): Bonus[] {
  const known = read.get(text);
  if (known) return known;
  const out: Bonus[] = [];
  for (const line of withoutReminders(text).split('\n')) {
    let ascended = false;
    let before: Bonus | undefined;
    // What a card gives others in quotes is theirs to have, not a bonus of its own.
    for (const raw of line.replace(/["“][^"”]*["”]/g, '…').split(/(?<=[.:])\s+|(?=\{a[a-z]*ded[a-z]*\})/i)) {
      if (ASCENDED.test(raw)) ascended = true;
      let s = raw.replace(ASCENDED, '').trim().replace(/[.:]$/, '');
      const lead = /^(?:If|As long as|While|When(?= you have spent)) (.+?), (.+)$/i.exec(s);
      let conditions: While[] = [];
      if (lead) {
        const w = readWhile(lead[1]);
        if (!w) continue;
        conditions = w;
        s = lead[2];
      }
      const m = /^(.+?) (?:gets?|has|have|gains?) (?:[a-z ,]*?)([+-])(\d+|X)\/([+-])(\d+|X)\b(.*)$/i.exec(s);
      if (!m) continue;
      const [, subject, s1, n1, s2, n2, rest] = m;
      // For the turn only, unless it lasts just as long as what it hangs on.
      const lasting = conditions.some((c) => c.is === 'initiative' || c.is === 'focusSpent');
      if (/until end of turn|this turn$/i.test(rest) && !lasting && !/focus you spent this turn$/i.test(rest)) continue;
      const instead = /\binstead\b/i.test(rest);
      const who = /^(?:they|this|it)$/i.test(subject) && instead && before ? before.who : readWho(subject);
      if (!who) continue;
      const tail = / if (.+)$/i.exec(rest.replace(/\s+instead\b/i, ''));
      if (tail) {
        const w = readWhile(tail[1]);
        if (!w) continue;
        conditions = [...conditions, ...w];
      }
      const x = /X/.test(n1 + n2) ? readAmount(/where X is ([^,]+)/i.exec(rest)?.[1] ?? '') : null;
      if (/X/.test(n1 + n2) && !x) continue;
      const amount = (n: string): Amount => (n === 'X' ? x! : { is: 'number', n: Number(n) });
      before = { who, attack: amount(n1), defense: amount(n2), sign: [s1 === '-' ? -1 : 1, s2 === '-' ? -1 : 1], while: conditions, instead, ascended };
      out.push(before);
    }
  }
  read.set(text, out);
  return out;
}

// ---------- Working them out ----------

const singular = (w: string) => (w === 'thralls' || /[^s]s$/.test(w) ? w.slice(0, -1) : w);

function inGroup(card: CardInstance, types: string): boolean {
  if (!types) return true;
  return types
    .split(/\s*,\s*(?:and\s+)?|\s+and\s+/)
    .filter(Boolean)
    .some((name) => isType(card, singular(name)) || (name.includes(' ') && name.split(' ').every((w) => isType(card, singular(w)))));
}

const inPlay = (c: CardInstance) => c.zone === 'field' || c.zone === 'leylineRow';

/** What's attached to each card, looked up once for a state. */
const attached = new WeakMap<GameState['cards'], Map<string, CardInstance[]>>();
function attachedTo(state: GameState, id: string): CardInstance[] {
  let map = attached.get(state.cards);
  if (!map) {
    map = new Map();
    for (const c of Object.values(state.cards)) if (c.attachedTo && inPlay(c)) map.set(c.attachedTo, [...(map.get(c.attachedTo) ?? []), c]);
    attached.set(state.cards, map);
  }
  return map.get(id) ?? [];
}

/** "Enchanted creature … loses all types and abilities": nothing it prints counts. */
function silenced(state: GameState, card: CardInstance): boolean {
  return isMorphed(card) || attachedTo(state, card.id).some((c) => /loses all (?:types and )?abilities/i.test(c.rulesText ?? ''));
}

/** The text that counts on a card in play: a Lord's is the side it's on. */
const liveText = (card: CardInstance) => (card.zone === 'nexusLord' && card.isFlipped ? card.backRulesText : card.rulesText) ?? '';

/** A player's Intelligence or Leadership: their Lord's, and whatever raises it. */
export function playerStat(state: GameState, player: PlayerId, stat: 'intelligence' | 'leadership'): number {
  let total = 0;
  const raise = new RegExp(`Your \\{${stat}\\} ?is increased by (\\d+)|Increase your \\{${stat}\\} ?by (\\d+)\\.?\\s*(?:\\n|$)`, 'i');
  for (const c of Object.values(state.cards)) {
    if (c.owner !== player) continue;
    if (c.zone === 'nexusLord') total += lordStat(c, stat);
    else if (inPlay(c) && c.rulesText) {
      const m = raise.exec(c.rulesText);
      if (m && !silenced(state, c)) total += Number(m[1] ?? m[2]);
    }
  }
  return total;
}

function valueOf(state: GameState, a: Amount, you: PlayerId, on: CardInstance): number {
  switch (a.is) {
    case 'number':
      return a.n;
    case 'stat':
      return playerStat(state, you, a.stat);
    case 'focusSpent':
      return state.turnUse?.[you]?.focus ?? 0;
    case 'countersOnIt':
      return Object.entries(on.counters).find(([k]) => k.toLowerCase() === a.name.toLowerCase())?.[1] ?? 0;
  }
}

function holds(state: GameState, w: While, you: PlayerId, on: CardInstance): boolean {
  switch (w.is) {
    case 'stat':
      return playerStat(state, you, w.stat) >= w.atLeast;
    case 'life':
      return state.players[you].health >= w.atLeast;
    case 'focusSpent':
      return (state.turnUse?.[you]?.focus ?? 0) >= w.atLeast;
    case 'initiative':
      return state.initiative === you;
    case 'exhausted':
      return on.exhausted;
    case 'control':
      return Object.values(state.cards).some((c) => c.owner === you && inPlay(c) && (c.type.toLowerCase() === w.what || isType(c, w.what)));
  }
}

function covers(source: CardInstance, who: Who, card: CardInstance): boolean {
  if (who.scope === 'this') return source.id === card.id;
  if (who.scope === 'attached') return source.attachedTo === card.id;
  if (who.scope === 'yours' && source.owner !== card.owner) return false;
  if (who.others && source.id === card.id) return false;
  if (who.notAffinity && affinityOf(card) === who.notAffinity) return false;
  if (who.counter && !Object.keys(card.counters).some((k) => k.toLowerCase() === who.counter)) return false;
  return inGroup(card, who.types);
}

/** Its attack and defense before anything is added: printed, or what it has become. */
function baseOf(state: GameState, card: CardInstance): [number, number] | null {
  if (isMorphed(card)) return [1, 1];
  for (const c of attachedTo(state, card.id)) {
    const becomes = /\bbecomes an? (\d+)\/(\d+)/i.exec(c.rulesText ?? '');
    if (becomes) return [Number(becomes[1]), Number(becomes[2])];
  }
  // "Vindicator of Seris' Attack is X, where X is your {leadership}."
  const x = /\bAttack is X, where X is ([^.]+)/i.exec(card.rulesText ?? '');
  const amount = x && readAmount(x[1]);
  const attack = amount ? valueOf(state, amount, card.owner, card) : card.power;
  return typeof attack !== 'number' || typeof card.toughness !== 'number' ? null : [attack, card.toughness];
}

/** A creature's attack and defense right now (null for an X/X no one has filled in). */
export function statsOf(state: GameState, card: CardInstance): { attack: number; defense: number } | null {
  if (!isCreature(card)) return null;
  const base = baseOf(state, card);
  if (!base) return null;
  let [attack, defense] = base;
  for (const [name, n] of Object.entries(card.counters)) {
    const m = /^([+-]\d+)\/([+-]\d+)/.exec(name);
    if (m) {
      attack += Number(m[1]) * n;
      defense += Number(m[2]) * n;
    }
  }
  for (const t of card.temp ?? []) {
    attack += t.power ?? 0;
    defense += t.toughness ?? 0;
  }
  for (const source of Object.values(state.cards)) {
    if (!inPlay(source) && source.zone !== 'nexusLord') continue;
    const text = liveText(source);
    if (!/[+-][\dX]+\/[+-]/.test(text) || silenced(state, source)) continue;
    let last = [0, 0];
    for (const b of bonusesIn(text)) {
      if (!covers(source, b.who, card)) continue;
      if (b.ascended && !isAscended(state, source.owner)) continue;
      if (!b.while.every((w) => holds(state, w, source.owner, card))) continue;
      const add = [b.sign[0] * valueOf(state, b.attack, source.owner, card), b.sign[1] * valueOf(state, b.defense, source.owner, card)];
      if (b.instead) {
        attack -= last[0];
        defense -= last[1];
      }
      attack += add[0];
      defense += add[1];
      last = add;
    }
  }
  return { attack: Math.max(0, attack), defense };
}

/** Might something in play add to it that this can't see ("creatures you control of the chosen type")? */
export function mightBeTougher(state: GameState, card: CardInstance): boolean {
  return Object.values(state.cards).some((c) => inPlay(c) && c.id !== card.id && c.owner === card.owner && /creatures you control of the chosen type/i.test(c.rulesText ?? ''));
}

/** Protection on a creature: an enemy ability that chooses it costs this much more Resonance. */
export function protectionOf(state: GameState, card: CardInstance): number {
  if (card.zone !== 'field' && card.zone !== 'leylineRow') return 0;
  const ascended = isAscended(state, card.owner);
  const live = (text: string) =>
    withoutReminders(text)
      .split('\n')
      .filter((line) => ascended || !ASCENDED.test(line))
      .join('\n');
  let total = 0;
  if (!isMorphed(card)) {
    const own = live(card.rulesText ?? '').replace(/"[^"]*"|“[^”]*”/g, '');
    // As a keyword of its own ("Soar, Protection 2"), not one it gives others.
    for (const m of own.matchAll(/(?:^|[,\n]|\bthis (?:has|gains) )\s*Protection (\d+)/gi)) total += Number(m[1]);
  }
  if (!isCreature(card)) return total;
  for (const c of Object.values(state.cards)) {
    if (!inPlay(c) || c.owner !== card.owner || isMorphed(c)) continue;
    const text = live(c.rulesText ?? '');
    if (c.attachedTo === card.id) {
      const m = /(?:enchanted|armed) creature[^.]*Protection (\d+)/i.exec(text);
      if (m) total += Number(m[1]);
    }
    const all = /(while this is ready, )?(other )?creatures you control (?:gain|have) Protection (\d+)/i.exec(text);
    if (all && !(all[1] && c.exhausted) && !(all[2] && c.id === card.id)) total += Number(all[3]);
  }
  return total;
}
