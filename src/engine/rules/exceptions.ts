import type { CardParts, Cond, Effect, Mode, Part, Replacement } from './parts';
import { readAmount, readFilter } from './phrases';

// THE EXCEPTION LIBRARY: how the cards that don't fit the everyday parts are
// worded, and what parts they're read into.
//
// Most cards are read by clauses.ts and read.ts. A few mechanics are rarer —
// copying a spell, changing what something chose, a choice that gets used up
// — and each of those is a TEMPLATE here: a family of wordings, read into
// parts the rules core already knows how to carry out (special.ts runs the
// new effects, lasting.ts keeps the links and replacements).
//
// A new card that uses one of these wordings works with no new code. Like
// everything in the reader, this knows wordings, never card names, and a
// sentence it can't read all the way through is left for the player.

/** The templates, in words, for the Card Editor and RULES_ENGINE.md. */
export const TEMPLATES = [
  { name: 'Copies', does: 'Copy a spell or Edict on the stack, keeping its choices or making new ones', says: ['copy it and you may make new choices for the copy', 'you may copy it. You may choose another creature for the copy'] },
  { name: 'Redirects', does: 'Change what an enemy spell or ability chose to something else it could have chosen', says: ['an enemy chant or ability chooses another permanent you control', 'you choose a legal permanent you control instead'] },
  { name: 'Replacements', does: 'Something happens in place of something else', says: ['a source you control would inflict non-combat damage, you may have it inflict damage equal to your INT instead', 'The first time this would be sacrificed, reset all options instead'] },
  { name: 'Lasting links', does: 'An effect lasts only as long as a card stays as it is', says: ['gain control of it for as long as this remains exhausted', 'When this becomes ready or leaves the field, destroy that creature', 'While that creature remains banished this way, this has the chosen ability'] },
  { name: 'Readying choices', does: 'A permanent can be kept exhausted', says: ['You may choose to not ready this at the start of the turn', 'you may pay F1, if you do, this does not ready next turn'] },
  { name: 'Borrowed keywords', does: 'Take a keyword from another creature', says: ['choose one keyword ability that creature has'] },
  { name: 'Dice choices', does: 'Dice that add choices, rerolls, and results nothing else can change', says: ['roll 2d6, for each roll of 4-6, choose one more', 'Reroll any number of those dice', 'You may reroll the dice and choose one of the results', 'Other effects cannot modify or reroll this result'] },
  { name: 'Piles', does: 'A player splits cards into two piles, and a result picks one', says: ['the enemy separates their creatures into an odd pile and even pile', 'Only creatures in the pile matching the result can block this turn'] },
  { name: 'Marks', does: 'A card in a hand is revealed and watched until it is played', says: ['They reveal their hand and you choose a card from it', 'When they play that card'] },
  { name: 'Curses and used-up choices', does: 'A card remembers an enemy and the options already chosen', says: ['curse an enemy', 'the cursed enemy chooses one that hasn\'t been chosen yet', 'After all options have been chosen, sacrifice this'] },
  { name: 'Deck top', does: 'Reveal the top card of the deck, then cast it or take it', says: ['reveal the top card of your deck, if it\'s a chant you may cast it without paying its resonance cost if it is less than or equal to your INT, otherwise put it into your hand'] },
] as const;

// ---------- Clauses: what a piece of a sentence does ----------

type Reads = (text: string) => Effect[] | null;

/** A clause in one of the templates' wordings. `more` reads the rest of a sentence. */
export function readSpecialClause(s: string, more: Reads): Effect[] | null {
  let m: RegExpExecArray | null;
  // Copies
  if (/^copy (?:it|that (?:spell|edict|chant))$/i.test(s)) return [{ do: 'copy' }];
  if (/^copy (?:it|that (?:spell|edict|chant)) and you may make new choices for the copy$/i.test(s)) return [{ do: 'copy', renew: 'all' }];
  // Redirects
  if ((m = /^you choose an? legal (.+?)$/i.exec(s))) {
    const among = readFilter(m[1]);
    return among && [{ do: 'redirect', among }];
  }
  // Lasting links
  if ((m = /^gain control of (it|that creature) for as long as this (?:remains|stays|is) exhausted$/i.exec(s))) return [{ do: 'control', what: 'it', while: 'thisExhausted' }];
  // Readying choices
  if (/^this (?:does not|doesn't) ready (?:next turn|at the start of the next turn)$/i.test(s)) return [{ do: 'cant', who: 'this', what: 'ready' }];
  // "you may pay F1, if you do, …": the cost and what it pays for, in one sentence.
  if ((m = /^you may pay (?:(\d+) life|R(\d+)|F(\d+)),? (?:and )?if you do,? (.+)$/i.exec(s))) {
    const does = more(m[4]);
    if (!does) return null;
    const what = m[1] ? `${m[1]} life` : m[2] ? `${m[2]} Resonance` : `${m[3]} Focus`;
    return [{ do: 'may', text: `Pay ${what}`, does, ...(m[1] ? { life: Number(m[1]) } : m[2] ? { resonance: Number(m[2]) } : { focus: Number(m[3]) }) }];
  }
  // Piles
  if ((m = /^(?:the enemy|they) separates? their (creature|permanent)s into an? (\w+) pile and (?:an? )?(\w+) pile$/i.exec(s))) return [{ do: 'piles', what: { kinds: [m[1].toLowerCase()], side: 'enemy' }, names: [m[2].toLowerCase(), m[3].toLowerCase()] }];
  // Marks
  if (/^(?:they|the enemy|that enemy) reveals? their hand and you choose a card from it$/i.test(s)) return [{ do: 'revealHand' }, { do: 'choose', what: { kinds: ['card'], zone: 'hand', side: 'enemy' }, n: 1, late: true }, { do: 'mark' }];
  // Curses
  if (/^curse an enemy$/i.test(s)) return [{ do: 'curse' }];
  // Deck top
  if (/^reveal the top card of your deck$/i.test(s)) return [{ do: 'revealTop' }];
  if ((m = /^reveal the top card of your deck, if it's an? (\w+),? you may cast it without paying its resonance cost(?: if (?:it|its resonance cost) is (?:less than or equal to|at most) (.+?))?, otherwise put it (?:in|into) your hand$/i.exec(s))) {
    const kind = readFilter(m[1]);
    const max = m[2] ? readAmount(m[2]) : null;
    if (!kind || (m[2] && max === null)) return null;
    const hand: Effect = { do: 'toHand', what: 'it' };
    const fits: Cond = { is: 'itIs', what: { ...kind, ...(max !== null ? { cost: { max } } : {}) } };
    return [{ do: 'revealTop' }, { do: 'if', if: [fits], then: [{ do: 'may', text: 'Cast it without paying its Resonance cost', does: [{ do: 'castFree' }], otherwise: [hand] }], else: [hand] }];
  }
  return null;
}

// ---------- Sentences that change what came before ----------

/** The last effect of this kind, however deep, changed. Null if there isn't one. */
function changeLast(body: Effect[], kind: Effect['do'], change: (e: Effect) => Effect | null): Effect[] | null {
  for (let i = body.length - 1; i >= 0; i -= 1) {
    const e = body[i];
    if (e.do === kind) {
      const next = change(e);
      return next && [...body.slice(0, i), next, ...body.slice(i + 1)];
    }
    const inner = (list: Effect[] | undefined) => (list ? changeLast(list, kind, change) : null);
    if (e.do === 'may') {
      const does = inner(e.does);
      if (does) return [...body.slice(0, i), { ...e, does }, ...body.slice(i + 1)];
    }
    if (e.do === 'if') {
      const then = inner(e.then);
      if (then) return [...body.slice(0, i), { ...e, then }, ...body.slice(i + 1)];
    }
  }
  return null;
}

/**
 * A sentence of one of the templates that adds to, or changes, the ability so
 * far. `when` is its condition (Ascended, say). Null if it isn't one.
 */
export function readSpecialSentence(s: string, body: Effect[], when: Cond[]): Effect[] | null {
  let m: RegExpExecArray | null;
  const add = (...e: Effect[]) => [...body, ...(when.length ? [{ do: 'if', if: when, then: e } satisfies Effect] : e)];
  // Dice choices
  if (/^Reroll any number of (?:those|the) dice$/i.test(s)) return changeLast(body, 'roll', (e) => (e.do === 'roll' ? { ...e, reroll: { kind: 'any', ...(when[0] ? { if: when[0] } : {}) } } : null));
  if (/^You may reroll the (?:dice|die) and choose one of the results$/i.test(s)) return changeLast(body, 'roll', (e) => (e.do === 'roll' ? { ...e, reroll: { kind: 'pick', ...(when[0] ? { if: when[0] } : {}) } } : null));
  if (/^Other effects (?:cannot|can't) modify or reroll this result$/i.test(s)) return changeLast(body, 'roll', (e) => (e.do === 'roll' ? { ...e, locked: true } : null));
  // Piles
  if (/^Only (?:creatures|those) in the pile matching the result can block this turn$/i.test(s)) return add({ do: 'onlyPileBlocks' });
  // Marks: being marked already keeps it revealed.
  if (/^That card remains revealed until it is played$/i.test(s)) return body;
  // Borrowed keywords
  if (/^(?:Then )?choose one keyword ability (?:that creature|it) has$/i.test(s)) return add({ do: 'pickKeyword' });
  if (/^While (?:that creature|it) remains banished this way, this has the chosen ability$/i.test(s)) return add({ do: 'borrow' });
  // Lasting links
  if (/^When this becomes ready or leaves the field, destroy (?:that creature|it)$/i.test(s)) return add({ do: 'tie', what: 'it', end: 'destroy' });
  // Curses and used-up choices
  if (/^After all (?:options|modes) have been chosen, sacrifice this$/i.test(s)) {
    const modes = [...body].reverse().find((e): e is Extract<Effect, { do: 'modes' }> => e.do === 'modes' && !!e.fresh);
    return modes ? add({ do: 'if', if: [{ is: 'allUsed', of: modes.modes.length }], then: [{ do: 'sacrifice', what: 'this' }] }) : null;
  }
  // Copies
  if (/^You may choose another creature for the copy$/i.test(s)) return changeLast(body, 'copy', (e) => (e.do === 'copy' ? { ...e, renew: 'creature' } : null));
  // Redirects: "If you do, you choose a legal permanent you control instead." / "You may choose any legal permanent instead."
  if ((m = /^If you do, you choose an? legal (.+?) instead$/i.exec(s))) {
    const among = readFilter(m[1]);
    const last = body.at(-1);
    return among && last?.do === 'may' ? [...body.slice(0, -1), { ...last, does: [...last.does, { do: 'redirect', among }] }] : null;
  }
  if ((m = /^You may choose any legal (\w+) instead$/i.exec(s))) {
    const any = readFilter(m[1]);
    return (
      any &&
      changeLast(body, 'redirect', (e) => {
        if (e.do !== 'redirect') return null;
        const wider: Effect = { do: 'redirect', ...(any.kinds.includes('permanent') && !any.side ? {} : { among: any }) };
        return when.length ? { do: 'if', if: when, then: [wider], else: [e] } : wider;
      })
    );
  }
  return null;
}

// ---------- Lists: options that belong to more than one sentence ----------

/** Sentences that ask for the list of options below them. */
export const SHARES_LIST = /\bchooses? one (?:below|more|that hasn't been chosen yet)\b/i;

/**
 * Options listed under a sentence of one of the templates. `modes` reads the
 * list as it's printed. Null if the sentence isn't one.
 */
export function readSpecialList(s: string, body: Effect[], modes: () => Mode[] | null): Effect[] | null {
  let m: RegExpExecArray | null;
  // "Then roll 2d6, for each roll of 4-6, choose one more"
  if ((m = /^(?:Then )?roll (\d+)d6, for each roll of (\d)-(\d), choose one more$/i.exec(s))) {
    const list = modes();
    return list && [...body, { do: 'roll', dice: Number(m[1]) }, { do: 'modes', modes: list, n: { of: 'rolls', from: Number(m[2]), to: Number(m[3]) }, again: true }];
  }
  // "the cursed enemy chooses one that hasn't been chosen yet"
  if ((m = /^(the cursed enemy|the enemy|they|you) chooses? one( that hasn't been chosen yet)?$/i.exec(s))) {
    const theirs = !/^you$/i.test(m[1]);
    const list = modes();
    const done = list && (theirs ? list.map((x) => ({ ...x, does: forEnemy(x.does) })) : list);
    if (!done || done.some((x) => !x.does)) return null;
    return [...body, { do: 'modes', modes: done as Mode[], n: 1, ...(m[2] ? { fresh: true } : {}), ...(theirs ? { by: 'enemy' as const } : {}) }];
  }
  return null;
}

/**
 * What an option says, carried out by the enemy instead: "Discard a card" is
 * their discard, "Sacrifice a creature" one of theirs, of their choosing.
 * Null if any of it can't be turned around.
 */
export function forEnemy(does: Effect[]): Effect[] | null {
  const out: Effect[] = [];
  for (const e of does) {
    if (e.do === 'discard') out.push({ ...e, who: e.who === 'you' ? 'enemy' : 'you' });
    else if (e.do === 'loseLife' && e.who === 'you') out.push({ ...e, who: 'enemy' });
    else if (e.do === 'choose' && e.what.side === 'yours' && !e.what.zone && !e.by) out.push({ ...e, what: { ...e.what, side: 'enemy' }, by: 'enemy' });
    else if ((e.do === 'sacrifice' || e.do === 'destroy' || e.do === 'exhaust') && e.what === 'it') out.push(e);
    else return null;
  }
  return out;
}

// ---------- Whole sentences that belong to the card, not to an ability ----------

/** What a card-level sentence adds to the card. Null if it isn't one. */
export function readCardSentence(s: string, ascended: boolean, card: CardParts): Part | 'noted' | null {
  let m: RegExpExecArray | null;
  // Replacements
  if ((m = /^(The first time each turn )?a source you control would inflict (non-combat |combat )?damage, (you may have it|it) inflicts? damage equal to (.+?) instead$/i.exec(s))) {
    const n = readAmount(m[4]);
    if (n === null) return null;
    const r: Replacement = { would: 'damage', text: s, n, ...(m[1] ? { once: true } : {}), ...(/may/i.test(m[3]) ? { may: true } : {}), ...(m[2] ? { combat: /^combat/i.test(m[2]) } : {}) };
    (card.replace ??= []).push(r);
    return 'noted';
  }
  if ((m = /^The first time this would be sacrificed, (reset all options) instead$/i.exec(s))) {
    (card.replace ??= []).push({ would: 'sacrifice', text: s, first: true, ...(ascended ? { ascended } : {}), does: [{ do: 'resetModes' }] });
    return 'noted';
  }
  // Readying choices: kept exhausted while something depends on it, and asked each turn.
  if (/^You may choose (?:to not|not to) ready this at the start of (?:the |each )?turn$/i.test(s)) {
    card.staysDown = true;
    return { kind: 'triggered', text: 'Ready this, or keep it exhausted', when: [{ on: 'turnStart' }], if: [{ is: 'thisExhausted' }, { is: 'linked' }], does: [{ do: 'may', text: 'Ready this', does: [{ do: 'ready', what: 'this' }] }] };
  }
  return null;
}

/** "this does not ready" only matters while it's exhausted, and while something lasts as long as it is. */
export function onlyWhenHeld(part: Part, card: CardParts): void {
  const holds = (list: Effect[]): boolean => list.some((e) => (e.do === 'cant' && e.what === 'ready' && e.who === 'this') || (e.do === 'may' && holds(e.does)) || (e.do === 'if' && holds(e.then)));
  const links = [...card.activated, ...card.triggered].some((p) => JSON.stringify(p.does).match(/"do":"(?:tie)"|"while":"thisExhausted"/));
  if (part.kind === 'triggered' && holds(part.does) && !part.if?.length) part.if = [{ is: 'thisExhausted' }, ...(links ? [{ is: 'linked' } as Cond] : [])];
}

// ---------- What sets an ability off ----------

/** Triggers in the templates' wordings. Null if it isn't one. */
export function readSpecialEvent(e: string): Part['when'] | null {
  let m: RegExpExecArray | null;
  // Redirects
  if ((m = /^an enemy (?:chant|spell)(?: or ability)? chooses (.+)$/i.exec(e))) {
    const what = readFilter(m[1]);
    return what && [{ on: 'chosen', what }];
  }
  // Marks
  if (/^(?:they|its owner|that enemy) plays? that card$/i.test(e)) return [{ on: 'played' }];
  // Copies: "you cast a chant that chooses only one creature"
  if ((m = /^you cast an? (.+?) that chooses only one (.+)$/i.exec(e))) {
    const what = readFilter(m[1]);
    const single = readFilter(m[2]);
    return what && single && [{ on: 'cast', what, single }];
  }
  // "a creature you control with an Oath counter inflicts combat damage to an enemy"
  if ((m = /^an? (.+? you control.*?) (?:deals|inflicts) (combat )?damage to an enemy$/i.exec(e))) {
    const by = readFilter(m[1]);
    return by && [{ on: 'damage', by, to: 'enemy', ...(m[2] ? { combat: true } : {}) }];
  }
  return null;
}
