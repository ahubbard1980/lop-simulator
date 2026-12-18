import { freeze } from 'immer';
import type { CardInstance } from '../types';
import { COST, readCost, readEffects, readTrigger, type Context } from './clauses';
import { onlyWhenHeld, readCardSentence, readSpecialList, readSpecialSentence, SHARES_LIST } from './exceptions';
import type { CardParts, Cond, DieFace, Effect, Mode, Num, Part } from './parts';
import { readAmount, readCond, readFilter } from './phrases';
import { lines, openingKeywords, readStatic, type Static } from './statics';
import { sentences } from './words';

// Reads a card's text into parts (parts.ts). It knows how cards are worded,
// not which cards there are: a sentence is read by taking off its condition,
// its trigger or its cost, then reading what's left as one thing after
// another (clauses.ts).
//
// A sentence it can't read all the way through is never half-read. The
// ability it belongs to is marked `byHand`, and the player carries it out.

// ---------- "Instead" ----------

/**
 * "{ascended} Learn 3 instead": finds what it takes the place of in what the
 * ability does so far — the things of the same sort — and leaves both, to be
 * settled when it's used.
 */
function inPlaceOf(body: Effect[], fresh: Effect[], when: Cond[]): Effect[] {
  const kinds = new Set(fresh.map((e) => e.do));
  const hits = body.flatMap((e, i) => (kinds.has(e.do) ? [i] : []));
  // Nothing of its sort ("Conjure those creatures with Rush instead"): it adds to all of it.
  const from = hits.length ? hits[0] : body.length;
  const to = hits.length ? hits.at(-1)! : body.length - 1;
  const old = body.slice(from, to + 1);
  // "Inflict 5 damage instead", "it gets +X/+X instead": to the same thing.
  const then = fresh.map((e): Effect => {
    if (e.do === 'pump' && e.who === 'it') {
      const was = old.find((o) => o.do === 'pump');
      return was?.do === 'pump' ? { ...e, who: was.who } : e;
    }
    if (e.do !== 'damage' || !e.same) return e;
    const was = old.find((o) => o.do === 'damage');
    return { do: 'damage', n: e.n, to: was?.do === 'damage' ? was.to : 'it' };
  });
  return [...body.slice(0, from), { do: 'if', if: when, then, ...(old.length ? { else: old } : {}) }, ...body.slice(to + 1)];
}

// ---------- A sentence ----------

/** The last thing done, inside an "if" if that's where it is, and how to change it. */
function lastOf(body: Effect[], change?: (e: Effect) => Effect): { last?: Effect; body: Effect[] } {
  const last = body.at(-1);
  if (last?.do === 'if' && last.then.length) {
    const inner = lastOf(last.then, change);
    return { last: inner.last, body: [...body.slice(0, -1), { ...last, then: inner.body }] };
  }
  return { last, body: last && change ? [...body.slice(0, -1), change(last)] : body };
}

/** Every effect in there, however deep, changed the same way. */
function deep(body: Effect[], change: (e: Effect) => Effect): Effect[] {
  return body.map((was) => {
    const e = change(was);
    if (e.do === 'if') return { ...e, then: deep(e.then, change), ...(e.else ? { else: deep(e.else, change) } : {}) };
    if (e.do === 'may' || e.do === 'times') return { ...e, does: deep(e.does, change) };
    if (e.do === 'roll' && e.table) return { ...e, table: e.table.map((f) => ({ ...f, does: deep(f.does, change) })) };
    return e;
  });
}

/** What X was in the sentence before: "those creatures get +X/+X instead". */
let lastX: Num | null = null;

const endsConjuring = (body: Effect[]): boolean => {
  const last = body.at(-1);
  if (!last) return false;
  if (last.do === 'if') return endsConjuring(last.then) || endsConjuring(last.else ?? []);
  return last.do === 'conjure' || last.do === 'readyMade';
};

/** Adds one sentence to what an ability does so far. Null if it can't be read. */
function readSentence(raw: string, body: Effect[], base: Context): Effect[] | null {
  let s = raw.trim().replace(/[.:]$/, '');
  const when: Cond[] = [];
  if (/^ASC:/.test(s)) {
    when.push({ is: 'ascended' });
    s = s.replace(/^ASC:\s*/, '');
  }
  if (/^Opener - /i.test(s)) {
    when.push({ is: 'opener' });
    s = s.replace(/^Opener - /i, '').replace(/^You may use your first action to cast this, if you do, /i, '');
  }
  const last = body.at(-1);
  const replaceLast = (...e: Effect[]) => [...body.slice(0, -1), ...e];
  // The rarer mechanics (exceptions.ts).
  const special = readSpecialSentence(s, body, when);
  if (special) return special;

  if (/^If you control the creature, this no longer causes loss of life at the start of turn$/i.test(s)) return [{ do: 'if', if: [...when, { is: 'youControlHost' }], then: [], else: body }];
  if (/^If you controlled the banished creature, return it to the field at end of turn under its owner's control$/i.test(s)) return last?.do === 'banish' ? replaceLast({ ...last, until: 'endOfTurnIfYours' }) : null;
  if (/^If a creature is put into your dustrealm this way, gain 1 life$/i.test(s)) return [...body, { do: 'if', if: [{ is: 'did' }], then: [{ do: 'life', n: 1 }] }];
  if (/^That creature remains banished for as long as this is on the field$/i.test(s)) return last?.do === 'banish' ? replaceLast({ ...last, until: 'thisLeaves' }) : null;
  if (/^If you cast it this way, banish it$/i.test(s)) return deep(body, (e) => (e.do === 'castFree' ? { ...e, then: 'banish' } : e));
  // "At the beginning of turn, remove an Animation counter": kept as the turn starts (turnTriggers.ts).
  if (/^At the beginning of turn, remove an Animation counter from it$|^When it has no Animation counters, put it into your dustrealm$/i.test(s)) return body;
  if (/^It cannot be played this turn$/i.test(s)) return last?.do === 'toHand' ? replaceLast({ ...last, locked: true }) : null;

  let instead = false;
  s = s.replace(/^Instead, (?:when this [^,]+, )?/i, () => ((instead = true), ''));
  s = s.replace(/^In addition, /i, '').replace(/^, in addition, /i, '');
  // "If …, …" — as many as there are.
  for (let m = /^If (.+?), (.+)$/is.exec(s); m; m = /^If (.+?), (.+)$/is.exec(s)) {
    // "If a creature was dealt damage this way, it cannot block this turn."
    if (/^a creature was dealt damage this way$/i.test(m[1])) {
      s = m[2];
      continue;
    }
    if (/^you don't$/i.test(m[1]) && last?.do === 'may') {
      const no = readEffects(m[2], { ...base, conjured: false });
      return no && replaceLast({ ...last, otherwise: no });
    }
    const c = readCond(m[1]);
    if (!c) break;
    when.push(...c);
    s = m[2];
  }
  // "Otherwise, …": when the sentence before it didn't apply.
  const otherwise = /^Otherwise, (.+)$/i.exec(s);
  if (otherwise) {
    const does = last?.do === 'if' && !last.else ? readEffects(otherwise[1], { ...base, conjured: false }) : null;
    return does && last?.do === 'if' ? replaceLast({ ...last, else: does }) : null;
  }
  if (/ instead\b/i.test(s)) {
    instead = true;
    s = s.replace(/ instead\b/i, '');
  }
  s = s.replace(/^In addition, /i, '');
  // "where X is …", wherever it stands in the sentence
  let x: Num | null = base.x;
  const where = /,? ?where X is (.+?)(?=$|, and they|\. )/i.exec(s);
  if (where) {
    const bare = where[1].replace(/, and (.+)$/i, '');
    x = readAmount(where[1]) ?? readAmount(bare);
    if (x === null) return null;
    lastX = x;
    const used = readAmount(where[1]) !== null ? where[0].length : where[0].length - (where[1].length - bare.length);
    s = `${s.slice(0, where.index)}${s.slice(where.index + used)}`.trim().replace(/,$/, '');
  }
  const c: Context = { conjured: endsConjuring(body), x: x ?? lastX };

  // Choosing both
  if (/^(?:you may (?:choose|do) both|(?:if you do, )?choose both)$/i.test(s)) {
    const i = body.findLastIndex((e) => e.do === 'modes');
    const modes = body[i];
    if (modes?.do !== 'modes') return null;
    return body.map((e, k) => (k === i ? { ...modes, all: when[0] ?? { is: 'ascended' }, ...(/^you may/i.test(s) ? {} : { allMust: true }) } : e));
  }

  // Dice
  if (/^Increase the result by 1$/i.test(s)) return body.map((e) => (e.do === 'roll' ? { ...e, plus: { if: when[0], n: 1 } } : e));
  if (instead && /^Roll 2d6$/i.test(s) && body[0]?.do === 'roll') return [{ do: 'if', if: when, then: [{ ...body[0], dice: 2 }], else: [body[0]] }, ...body.slice(1)];
  let m: RegExpExecArray | null;
  if ((m = /^On an? (\d)-(\d),? (.+)$/i.exec(s)) && last?.do === 'roll') {
    const does = readEffects(m[3], c);
    return does && replaceLast({ ...last, table: [...(last.table ?? []), { from: Number(m[1]), to: Number(m[2]), text: m[3], does }] });
  }
  if ((m = /^(.+) unless you rolled an? (\d)-(\d)$/i.exec(s)) && lastOf(body).last?.do === 'roll') {
    const does = readEffects(m[1], c);
    const table = [{ from: -9, to: Number(m[2]) - 1, text: m[1], does: does ?? [] }];
    return does && lastOf(body, (e) => (e.do === 'roll' ? { ...e, table } : e)).body;
  }

  // "Discard a card unless your INT is 3 or greater"
  if ((m = /^(.+) unless (.+)$/i.exec(s)) && !/pays R\d+$/i.test(s)) {
    const un = readCond(m[2]);
    const does = un && readEffects(m[1], c);
    return does ? [...body, { do: 'if', if: un!.map((w): Cond => ({ is: 'not', what: w })), then: does }] : null;
  }
  // "… if your INT is 4 or greater" at the end
  if ((m = /^(.+?) if ((?:your|you|the enemy|this) .+)$/i.exec(s))) {
    const also = readCond(m[2]);
    if (also) {
      when.push(...also);
      s = m[1];
    }
  }

  if (/^repeat this process, you may choose another creature you control$/i.test(s)) return [...body, { do: 'if', if: when, then: body.slice() }];
  if ((m = /^For each creature sacrificed this way, (.+)$/i.exec(s))) {
    const does = readEffects(m[1], c);
    return does && [...body, { do: 'times', n: { of: 'tally', name: 'sacrificed' }, does }];
  }
  if ((m = /^For each enemy creature banished this way, conjure (.+)$/i.exec(s))) {
    const does = readEffects(`conjure ${m[1]}`, c);
    return does?.length === 1 && does[0].do === 'conjure' ? [...body, { ...does[0], n: { of: 'tally', name: 'banished' } }] : null;
  }

  // "you may cast that card without paying its resonance cost this turn, then banish it"
  const does: Effect[] | null = /^Choose a chant with resonance cost 2 or less in your dustrealm, you may cast that card without paying its resonance cost this turn, then banish it$/i.test(s)
    ? [{ do: 'choose', what: { kinds: ['chant'], zone: 'dustrealm', side: 'yours', cost: { max: 2 } }, n: 1 }, { do: 'may', text: 'Cast it without paying its Resonance cost, then banish it', does: [{ do: 'castFree', then: 'banish' }] }]
    : readEffects(s, c);
  if (!does) return null;
  const [one] = does;

  // "It is a 1/1 primal Plant in addition to its other types", said of a copy
  if (one?.do === 'become' && last?.do === 'copyToken') return replaceLast({ ...last, size: one.size, types: one.types, affinity: one.affinity });
  // "If they have no focus, they lose 2 life instead."
  if (instead && when.some((w) => w.is === 'noFocus') && last?.do === 'loseFocus' && one?.do === 'loseLife') return replaceLast({ ...last, orLife: one.n as number });
  // "…put it on the field exhausted instead", after a search
  if (instead && last?.do === 'search' && one?.do === 'toField') return replaceLast({ do: 'if', if: when, then: [{ ...last, to: 'field' }], else: [last] });
  if (instead) return inPlaceOf(body, does, when.length ? when : [{ is: 'ascended' }]);
  // "you may …", then "If you do, …"
  if (when.length === 1 && when[0].is === 'did' && last?.do === 'may') return replaceLast({ ...last, does: [...last.does, ...does] });
  return [...body, ...(when.length ? [{ do: 'if', if: when, then: does } satisfies Effect] : does)];
}

/** Plain sentences, one after another (a mode, a die's face, an ability another card gives). */
function readBody(text: string, c: Context = { conjured: false, x: null }): Effect[] | null {
  let body: Effect[] = [];
  for (const raw of sentences(text)) {
    const next = readSentence(raw, body, c);
    if (!next) return null;
    body = next;
  }
  return body;
}

// ---------- A card ----------

interface Block {
  text: string;
  /** Lines listed under it: modes, or the faces of a die. */
  list: string[];
}

const LISTED = /^(?:-|\d(?:-\d)? ?(?::|- ))/;

/** Lines, with the modes and die faces listed under one gathered to it. */
function blocks(text: string): Block[] {
  const out: Block[] = [];
  for (const line of lines(text)) {
    // "…choose one: - Draw a card. - Gain 1 focus." inside a quoted ability
    if (LISTED.test(line) && out.length) out.at(-1)!.list.push(line);
    else out.push({ text: line, list: [] });
  }
  return out;
}

/** Options listed under a sentence, as printed. Null if any can't be read. */
function modesOf(list: string[]): Mode[] | null {
  const modes: Mode[] = [];
  for (const l of list) {
    const text = l.replace(/^- ?/, '');
    const does = readBody(text);
    if (!does) return null;
    modes.push({ text: text.replace(/\.$/, ''), does });
  }
  return modes;
}

function readFaces(list: string[]): DieFace[] | null {
  const out: DieFace[] = [];
  for (const l of list) {
    const m = /^(\d)(?:-(\d))? ?(?::|-) ?(.+)$/.exec(l);
    const any = m && /^Choose one effect numbered (\d)-(\d)\.?$/i.exec(m[3]);
    const does: Effect[] | null = any
      ? [{ do: 'modes', n: 1, modes: out.filter((f) => f.from >= Number(any[1]) && f.to <= Number(any[2])).map((f) => ({ text: f.text.replace(/\.$/, ''), does: f.does })) }]
      : m && readBody(m[3]);
    if (!m || !does) return null;
    out.push({ from: Number(m[1]), to: Number(m[2] ?? m[1]), text: m[3], does });
  }
  return out;
}

const LIMIT = /^(?:This triggers (?:only )?once (?:per|each) turn|Activate (?:this )?only once (?:per|each) turn)$/i;
/** Said on the card, and kept somewhere other than here (costs.ts, checks.ts, stats.ts, options.ts) — or true anyway. */
const ELSEWHERE = [
  // What happens to a reroll (run.ts diceHelp).
  /^If you do, use the new result$/i,
  /^You may use either result instead$/i,
  /^You may control only one /i,
  /^Activate (?:this )?only as a ritual$/i,
  /^This enters(?: the field)? exhausted$/i,
  /^This can only be played if (?:it|this) shares an affinity with your Nexus Lord$/i,
  /^Enemy (?:edicts|ultimates) and (?:edicts|ultimates) cost \d+ (?:more|additional) focus to activate$/i,
  /^Your (?:INT|LDR) ?is increased by \d+$/i,
  /^Increase your (?:INT|LDR) ?by \d+$/i,
  / Attack is X, where X is /i,
  /^Creatures with Reassemble require banishing one fewer other creature card, to a minimum of 1$/i,
  /^Cards can't cost less than R2 to cast$/i,
  /^Players can't gain focus from triggered abilities$/i,
  /^The first ritual with Intervene you cast each turn has Intervene R0$/i,
  /Primal leylines you control channel R2$/i,
  /^Chaotic Spawn tokens you control no longer sacrifice at the end of turn$/i,
  /\bthis costs (?:R\d+|X) ?less\b/i,
];

const known = new Map<string, CardParts>();

/** Everything a card does, as far as its text can be read. */
export const partsOf = (card: Pick<CardInstance, 'rulesText' | 'type'>): CardParts => readText(card.rulesText ?? '', card.type === 'Chant');

export function readText(text: string, chant = false): CardParts {
  const key = `${chant ? '!' : ''}${text}`;
  let out = known.get(key);
  if (!out) {
    // Every copy of the card shares it: nothing may use it up.
    out = freeze(new Reader(text, chant).card, true);
    known.set(key, out);
  }
  return out;
}

/** Goes through one card's text, sentence by sentence. */
class Reader {
  card: CardParts = { activated: [], triggered: [], unread: [] };
  private chant: boolean;
  private text: string;
  /** The ability the sentences belong to now. */
  private part: Part | null = null;
  private always: Static | undefined;

  constructor(text: string, chant: boolean) {
    this.chant = chant;
    this.text = text;
    lastX = null;
    for (const block of blocks(text)) this.block(block);
    for (const part of this.card.triggered) onlyWhenHeld(part, this.card);
  }

  private fail(s: string) {
    this.card.unread.push(s);
    if (this.part) this.part.byHand = true;
  }

  private block({ text, list }: Block) {
    const { card, chant } = this;
    const bare = text.replace(/^ASC:\s*/, '');
    const ascended = bare !== text;
    // Concentrating is the Concentrate phase's (engine/concentrate.ts).
    if (/^Concentrate/i.test(bare)) return;
    const opening = openingKeywords(bare);
    let line = opening.rest;
    for (const k of opening.keywords) {
      const n = Number(/\d+/.exec(k)?.[0] ?? 0);
      if (/^Reassemble/i.test(k)) card.reassemble = n;
      if (/^Consecrate/i.test(k)) line = this.consecrate(n, line);
    }
    const intervene = chant ? /^Intervene (\d+)\.? ?(.*)$/is.exec(line) : null;
    if (intervene) {
      card.intervene = Number(intervene[1]);
      line = intervene[2];
    }
    const all = sentences(line);
    // A line of its own starts a new ability, except on a Chant, and except
    // for one that only changes the ability before it.
    let fresh = !chant;
    // The list belongs to the sentence that asks for it.
    const asks = list.length ? Math.max(all.findLastIndex((x) => /\b(?:choose|select) one\b|\broll\b|for each result/i.test(x)), -1) : -1;
    const owner = asks < 0 ? all.length - 1 : asks;
    // "Choose one below. Then roll 2d6, for each roll of 4-6, choose one more": every sentence that asks for them.
    const sharing = list.length ? all.flatMap((x, i) => (SHARES_LIST.test(x) ? [i] : [])) : [];
    all.forEach((raw, i) => {
      const s = `${ascended && i === 0 && !/^ASC:/.test(raw) ? 'ASC: ' : ''}${raw}`;
      const mine = sharing.length ? sharing.includes(i) || (i === owner && /\b(?:choose|select) one below\b/i.test(raw)) : i === owner;
      if (this.sentence(s, mine ? list : [], fresh)) fresh = false;
    });
  }

  /** "Consecrate 2 …": what happens once you've gained that much life this turn. */
  private consecrate(n: number, line: string): string {
    const again = /^You may cast this from your dustrealm this turn\.(?: If you do, it enters with an (\w+) counter on it\.)?$/i.exec(line);
    if (again) {
      this.card.blessed = { life: n, ...(again[1] ? { counter: again[1] } : {}) };
      return '';
    }
    if (!line || COST.test(line)) return line;
    const does = readBody(line.replace(/^Ready this Leyline/i, 'Ready this'));
    this.part = { kind: 'triggered', text: line, when: [{ on: 'healedTo', atLeast: n }], once: true, does: does ?? [] };
    this.card.triggered.push(this.part);
    if (!does) this.fail(line);
    return '';
  }

  /** Takes in one sentence. True if it belongs to an ability that goes on from here. */
  private sentence(s: string, list: string[], fresh: boolean): boolean {
    const { card, chant } = this;
    const ascended = /^ASC:/.test(s);
    const bare = s.replace(/^ASC:\s*/, '').replace(/[.:]$/, '');
    let m: RegExpExecArray | null;

    // Rules about using it
    if (LIMIT.test(bare)) {
      if (this.part) this.part.once = true;
      return false;
    }
    if ((m = /^Intervene (\d+)$/i.exec(bare)) && this.part) {
      this.part.intervene = Number(m[1]);
      return false;
    }
    if ((m = /^Do this (?:only )?if (you (?:have )?.+)$/i.exec(bare)) && this.part) {
      const c = readCond(m[1]);
      if (c) (this.part.if ??= []).push(...c);
      else this.fail(s);
      return false;
    }
    if (!list.length && ELSEWHERE.some((re) => re.test(bare))) return false;
    // Replacements and readying choices belong to the card (exceptions.ts).
    const own = list.length ? null : readCardSentence(bare, ascended, card);
    if (own === 'noted') return false;
    if (own) {
      card.triggered.push(own);
      return false;
    }
    if ((m = /^You may pay an additional R(\d+) as you cast this spell$/i.exec(bare))) {
      card.optional = Number(m[1]);
      return false;
    }
    if ((m = /^As you cast this, sacrifice (.+)$/i.exec(bare))) {
      const what = readFilter(m[1].replace(/^an? /i, ''));
      if (what) card.also = { sacrifice: what };
      else this.fail(s);
      return false;
    }
    if ((m = /^Cast this only if (.+)$/i.exec(bare))) {
      const c = readCond(m[1]);
      if (c) card.castIf = c;
      else this.fail(s);
      return false;
    }
    if ((m = /^Arm (\d+)$/i.exec(bare))) {
      // A second Arm cost, after what it does for a Lord, is for arming the Lord.
      const lord = card.activated.some((a) => a.arm) && /Armed Nexus Lord/i.test(this.text);
      this.part = { kind: 'activated', text: `Arm ${m[1]}${lord ? ' your Nexus Lord' : ''}`, arm: lord ? 'lord' : 'creature', cost: { resonance: Number(m[1]) }, does: [...(lord ? [] : [{ do: 'choose', what: { kinds: ['creature'], side: 'yours' }, n: 1 } satisfies Effect]), { do: 'attach' }] };
      card.activated.push(this.part);
      return false;
    }
    // Always on (statics.ts)
    if (!chant && !list.length) {
      const always = readStatic(s, this.always);
      if (always) {
        this.always = always;
        return false;
      }
    }

    // An activated ability: its cost, then a colon.
    const paid = chant ? null : readCost(bare);
    if (paid) {
      const inDust = /^If this is in your dustrealm, (.+)$/i.exec(paid.rest);
      this.start({ kind: 'activated', text: bare, cost: paid.cost, does: [], ...(ascended ? { ascended } : {}), ...(paid.cost.banishThis || inDust ? { fromDust: true } : {}) });
      this.add(inDust ? inDust[1] : paid.rest, list);
      return true;
    }
    // A triggered ability: what sets it off, then a comma.
    const trigger = chant || /^Instead, /i.test(bare) ? null : readTrigger(bare);
    const changes = !!trigger && /\binstead\b/i.test(bare) && JSON.stringify(trigger.when) === JSON.stringify(this.part?.when);
    if (trigger && !changes) {
      this.start({ kind: 'triggered', text: bare, when: trigger.when, does: [], ...(trigger.once ? { once: true } : {}), ...(ascended ? { ascended } : {}) });
      this.add(trigger.rest, list);
      return true;
    }
    // Everything else goes on from what came before.
    const modifies = /^(?:ASC:|Opener - )/.test(s) || /\binstead\b/i.test(bare);
    if (chant) this.part = card.spell ??= { kind: 'spell', text: '', does: [] };
    else if (!this.part || (fresh && !modifies)) {
      // A permanent's line with no trigger: what it does as it's summoned ("Learn 2. Then draw a card.").
      this.start({ kind: 'triggered', text: '', when: [{ on: 'enter', who: 'this', summoned: true }], does: [], bare: true });
    }
    const part = this.part!;
    part.text = part.text ? `${part.text}. ${bare}` : bare;
    this.add(`${ascended ? 'ASC: ' : ''}${changes ? trigger!.rest : bare}`, list);
    return true;
  }

  private start(part: Part) {
    this.part = part;
    lastX = null;
    (part.kind === 'activated' ? this.card.activated : this.card.triggered).push(part);
  }

  /** Adds a sentence, and the modes or die faces listed under it, to the ability. */
  private add(sentence: string, list: string[]) {
    const part = this.part!;
    const next = list.length ? this.listed(sentence.trim().replace(/[.:]$/, ''), list, part.does) : readSentence(sentence, part.does, { conjured: false, x: null });
    if (next) part.does = next;
    else this.fail([sentence, ...list].join(' / '));
  }

  private listed(s: string, list: string[], body: Effect[]): Effect[] | null {
    const c: Context = { conjured: false, x: null };
    const special = readSpecialList(s, body, () => modesOf(list));
    if (special) return special;
    // "If you paid the additional cost, then choose one:"
    const only = /^If (.+?), (?:then )?choose one$/i.exec(s);
    const when = only && readCond(only[1]);
    if (only && !when) return null;
    // "Choose one for each point of INT you have, you may choose one mode more than once"
    const many = /^Choose one for each point of (INT|LDR) you have, you may choose one mode more than once$/i.exec(s);
    // "…, choose one:" — and whatever comes before it
    const choose = /^(.*?)(?:,? then |, | and |^(?:then )?)(?:choose|select) one(?: below)?$/is.exec(when ? 'choose one' : many ? 'choose one' : s);
    if (choose) {
      const before = choose[1].trim() ? readSentence(choose[1], body, c) : body;
      const modes = modesOf(list);
      if (!modes) return null;
      const pick: Effect = many ? { do: 'modes', modes, n: readAmount(`your ${many[1]}`)!, again: true } : { do: 'modes', modes, n: 1 };
      return before && [...before, when ? { do: 'if', if: when, then: [pick] } : pick];
    }
    const faces = readFaces(list);
    if (!faces) return null;
    // "roll a d6:"
    const roll = /^(?:(.+), )?roll a d6(?:, then (choose an enemy or enemy creature))?$/i.exec(s);
    if (roll) {
      const before = roll[1] ? readSentence(roll[1], body, c) : body;
      const then = roll[2] ? readEffects(roll[2], c) : null;
      if (!before || (roll[2] && !then)) return null;
      return [...before, ...(then ? [{ do: 'roll', dice: 1 } satisfies Effect, ...then, { do: 'byRoll', table: faces } satisfies Effect] : [{ do: 'roll', dice: 1, table: faces } satisfies Effect])];
    }
    // "roll 2d6. For each result:"
    const last = body.at(-1);
    return /^For each result$/i.test(s) && last?.do === 'roll' ? [...body.slice(0, -1), { ...last, table: faces }] : null;
  }
}
