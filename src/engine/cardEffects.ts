import { getTokenPool } from '../data/cardPools';
import type { CardTemplate } from '../data/placeholderCards';
import type { Affinity } from '../data/affinities';
import type { Action, ActionInput } from './actions';
import type { CardInstance, GameState, PlayerId, ZoneName } from './types';
import { isAscended, splitAscended } from './keywords';

// Reads what a card's rules text says it does with tokens and focus, for the
// two pieces of automation the sandbox does on a card's behalf:
//
//  - the right-click token rows (cardMenu.ts): every token a card's text can
//    conjure, with its art, ready to make in any number;
//  - "when this is summoned" effects that need no decision — a fixed focus
//    gain, a fixed number of tokens — which happen by themselves when the
//    card enters play (etbFollowUps, called from the store's dispatch).
//
// Anything with a choice, a die roll, an X or a condition is left to the
// player: the parser only takes sentences whose whole effect is certain.

export interface TokenOption {
  template: CardTemplate;
  /** How many the text conjures; null for X (the player decides). */
  count: number | null;
  /** The text says the token(s) enter ready. */
  ready: boolean;
}

const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
const AFFINITY_WORDS: Record<string, Affinity> = {
  chaotic: 'Chaos',
  corrupt: 'Corruption',
  primal: 'Primal',
  arcane: 'Arcane',
  divine: 'Divinity',
  prismatic: 'Prismatic',
};
// "conjure two 1/1 arcane Elf Soldiers. Those soldiers enter ready." — the
// count, the stats, an optional affinity word (either case: "Primal Plant"),
// then the token's capitalised name ("Elf Soldiers", "Dragon Whelps").
const AFF = '[Cc]haotic|[Cc]orrupt|[Pp]rimal|[Aa]rcane|[Dd]ivine|[Pp]rismatic';
const ITEM = `(an?|one|two|three|four|five|X|\\d+) (X|\\d+)/(X|\\d+) (?:(${AFF}) )?([A-Z][\\w'-]*(?: [A-Z][\\w'-]*)*)`;
const CONJURE_RE = new RegExp(`[Cc]onjure ${ITEM}`, 'g');
// The rest of a list: "Conjure a 2/2 primal Ursari Warrior, a 1/1 primal
// Drovi Scout and a 0/1 primal Plant."
const MORE_RE = new RegExp(`^(?:,? and|,) ${ITEM}`);
const ENTERS_READY_RE = /^[^.]*\.\s*(?:This|That|Those|These) [A-Za-z]+ enters? ready\b/;
// "conjure a 1/1 chaotic Spawn with Rush." — Rush enters ready.
const WITH_RUSH_RE = /^\s+with\b[^.]*\bRush\b/;

const sameWord = (text: string, name: string) => text === name || text === `${name}s` || text === `${name}es`;

/** The token-pool card a conjure phrase names, or a plain stand-in when the pool has none. */
function matchToken(words: string[], power: number | null, toughness: number | null, affinity: Affinity | undefined): CardTemplate {
  const pool = getTokenPool();
  let best: CardTemplate | null = null;
  let bestScore = -1;
  for (const tmpl of pool) {
    const nameWords = tmpl.name.split(' ');
    if (nameWords.length > words.length || !nameWords.every((w, i) => sameWord(words[i], w))) continue;
    // Longest name first ("Elf Captain" over "Elf"), then matching stats
    // (the 2/2 Ursari over the 1/1; for an X/X, the printing with X in its
    // stat boxes over one with them blank), then matching affinity.
    const statsMatch = power === null ? tmpl.power === undefined : tmpl.power === power && tmpl.toughness === toughness;
    const printedX = power === null && tmpl.xStats;
    const score = nameWords.length * 100 + (statsMatch ? 10 : 0) + (printedX ? 5 : 0) + (affinity && tmpl.affinity === affinity ? 1 : 0);
    if (score > bestScore) {
      best = tmpl;
      bestScore = score;
    }
  }
  if (best) {
    // An X/X token has no printed stats; a fixed one uses the text's.
    return power === null ? best : { ...best, power, toughness: toughness ?? undefined };
  }
  const name = words.map((w, i) => (i === words.length - 1 ? w.replace(/(?<=[a-z])s$/, '') : w)).join(' ');
  return { name, type: 'Token', affinity: affinity ?? 'Prismatic', power: power ?? undefined, toughness: toughness ?? undefined };
}

function parseConjures(text: string): TokenOption[] {
  return parseConjureGroups(text).flat();
}

/** Each "Conjure …" phrase in `text` as its own group (a list conjures several tokens in one go). */
function parseConjureGroups(text: string): TokenOption[][] {
  const out: TokenOption[][] = [];
  for (const first of text.matchAll(CONJURE_RE)) {
    let m: RegExpMatchArray | null = first;
    let end = first.index ?? 0;
    const group: TokenOption[] = [];
    while (m) {
      const [whole, countWord, p, t, affWord, name] = m;
      const count = countWord === 'X' ? null : (NUMBER_WORDS[countWord.toLowerCase()] ?? Number(countWord));
      const power = p === 'X' ? null : Number(p);
      const toughness = t === 'X' ? null : Number(t);
      const affinity = affWord ? AFFINITY_WORDS[affWord.toLowerCase()] : undefined;
      group.push({ template: matchToken(name.split(' '), power, toughness, affinity), count, ready: false });
      end += whole.length;
      m = text.slice(end).match(MORE_RE);
    }
    // "Those soldiers enter ready." / "… with Rush." covers everything the
    // sentence conjured.
    const rest = text.slice(end);
    const ready = ENTERS_READY_RE.test(rest) || WITH_RUSH_RE.test(rest);
    out.push(group.map((g) => ({ ...g, ready })));
  }
  return out;
}

const tokenKey = (t: CardTemplate) => `${t.imageUrl ?? ''}|${t.name}|${t.power ?? 'X'}/${t.toughness ?? 'X'}`;

/** Every distinct token a card's text (both faces, for a Nexus Lord) can conjure. */
export function tokenOptionsFor(card: Pick<CardInstance, 'rulesText' | 'backRulesText'>): TokenOption[] {
  const seen = new Map<string, TokenOption>();
  for (const text of [card.rulesText, card.backRulesText]) {
    if (!text) continue;
    for (const opt of parseConjures(text)) {
      const key = tokenKey(opt.template);
      if (!seen.has(key)) seen.set(key, opt);
    }
  }
  return [...seen.values()];
}

/** A token template as a CREATE_TOKEN for `owner`. */
export function tokenAction(
  tmpl: CardTemplate,
  owner: PlayerId,
  player: PlayerId,
  opts: { position?: { x: number; y: number }; ready?: boolean; auto?: boolean } = {},
): ActionInput {
  return {
    type: 'CREATE_TOKEN',
    player,
    targetPlayer: owner,
    name: tmpl.name,
    cardType: 'Token',
    power: tmpl.power,
    toughness: tmpl.toughness,
    affinity: tmpl.affinity,
    imageUrl: tmpl.imageUrl,
    rulesText: tmpl.rulesText,
    zone: 'field',
    ...(opts.position ? { position: opts.position } : {}),
    ...(opts.ready ? { ready: true } : {}),
    ...(opts.auto ? { auto: true } : {}),
  };
}

/** Field spots for `count` new tokens beside `source` (or along the middle of the field). */
export function tokenPositions(source: CardInstance | null, count: number): { x: number; y: number }[] {
  const base = source && source.zone === 'field' ? source.position : { x: 38, y: 50 };
  const step = 9;
  return Array.from({ length: count }, (_, i) => {
    let x = base.x + step * (i + 1);
    if (x > 94) x = base.x - step * (i + 1 - Math.floor((94 - base.x) / step));
    return { x: Math.min(94, Math.max(6, x)), y: base.y };
  });
}

// "When this is summoned, gain 1 focus." / "When this enters or leaves the
// field, gain 1 Focus." — the whole sentence, nothing conditional after it.
// ("Summoned" means played from hand; "enters" is from anywhere.)
const FOCUS_RE = /When this (is summoned|enters(?: the field)?(?: or leaves the field)?), gain (\d+) focus\s*(?:\.|$)/i;
// "When this is summoned[ and at the beginning of the turn], conjure …"
const ETB_CONJURE_RE =
  /When this (is summoned|enters(?: the field)?)(?: and at the (?:beginning|start) of (?:the|your|each) turn)?, (conjure [^.]*\.(?:\s*(?:This|That|Those|These) [A-Za-z]+ enters? ready\.)?)/i;
// Text a card grants to something else ('Enchanted creature has "When this
// enters, …"') is about that other card, not this one.
const QUOTED_RE = /"[^"]*"|“[^”]*”/g;
// Something in an ascended clause that makes the tokens enter ready.
const ASCENDED_READY_RE = /\benters? ready\b|\bwith Rush\b/i;
// A Chant whose resolution needs a decision or a roll — left to the player.
const CHANT_DECISION_RE = /\bchoose one\b|\broll (?:a|\d+)?\s*d\d|\bd6\b/i;


/**
 * The tokens with the ascended clause applied, when the controller's Nexus
 * Lord is ascended: "Conjure two 0/1 primal Plants instead. Those Plants
 * enter ready." replaces them; "Those Whelps enter ready." / "…with Rush
 * instead." readies them.
 */
function withAscended(tokens: TokenOption[], ascended: string | null, isAscended: boolean): TokenOption[] {
  if (!isAscended || !ascended || tokens.length === 0) return tokens;
  const [replacement] = parseConjureGroups(ascended);
  if (replacement && /\binstead\b/i.test(ascended) && replacement.every((t) => t.count !== null)) return replacement;
  if (ASCENDED_READY_RE.test(ascended)) return tokens.map((t) => ({ ...t, ready: true }));
  return tokens;
}

interface AutoEffects {
  focusOnEnter: number;
  focusOnLeave: number;
  /** Fixed-count tokens only. */
  tokens: TokenOption[];
}

const NO_EFFECTS: AutoEffects = { focusOnEnter: 0, focusOnLeave: 0, tokens: [] };

/**
 * A permanent's certain "when this is summoned / enters" effects. `summoned`:
 * it came from its owner's hand — "when this is summoned" doesn't fire for a
 * card returned from the Dustrealm or Banished; "when this enters" does.
 */
function etbEffects(rulesText: string | undefined, isAscended: boolean, summoned: boolean): AutoEffects {
  if (!rulesText) return NO_EFFECTS;
  const split = splitAscended(rulesText);
  const base = split.base.replace(QUOTED_RE, '');
  const { ascended } = split;
  const out: AutoEffects = { focusOnEnter: 0, focusOnLeave: 0, tokens: [] };
  const fires = (trigger: string) => summoned || !/summoned/i.test(trigger);
  const focus = base.match(FOCUS_RE);
  if (focus) {
    if (fires(focus[1])) out.focusOnEnter = Number(focus[2]);
    if (/leaves/i.test(focus[1])) out.focusOnLeave = Number(focus[2]);
  }
  const conj = base.match(ETB_CONJURE_RE);
  if (conj && fires(conj[1])) {
    const [group] = parseConjureGroups(conj[2].replace(/^conjure/, 'Conjure'));
    if (group && group.every((t) => t.count !== null)) out.tokens = withAscended(group, ascended, isAscended);
  }
  return out;
}

/**
 * A Chant's certain effects as it's cast: every sentence that is simply
 * "Gain N focus." or starts "Conjure …" with a fixed number. A Chant with a
 * mode to choose or a die to roll is left entirely to the player; so is
 * anything behind an "If …" or "For each …".
 */
function chantEffects(rulesText: string | undefined, isAscended: boolean): AutoEffects {
  if (!rulesText) return NO_EFFECTS;
  const { base, ascended } = splitAscended(rulesText);
  if (CHANT_DECISION_RE.test(base)) return NO_EFFECTS;
  // Reminder text "*(…)*" out, leaving a sentence break where it was.
  const clean = base.replace(/\*?\s*\([^)]*\)\s*\*?/g, '. ');
  const sentences = clean
    .split(/(?<=\.)\s+|\n+/)
    .map((x) => x.trim())
    .filter((x) => x && x !== '.');
  const out: AutoEffects = { focusOnEnter: 0, focusOnLeave: 0, tokens: [] };
  sentences.forEach((sentence, i) => {
    const focus = sentence.match(/^Gain (\d+) focus\.?$/i);
    if (focus) out.focusOnEnter += Number(focus[1]);
    if (/^Conjure /.test(sentence)) {
      // The next sentence can say they enter ready.
      const [group] = parseConjureGroups(`${sentence} ${sentences[i + 1] ?? ''}`);
      if (group && group.every((t) => t.count !== null)) out.tokens.push(...group);
    }
  });
  out.tokens = withAscended(out.tokens, ascended, isAscended);
  return out;
}

const IN_PLAY = new Set<ZoneName>(['field', 'leylineRow']);

/**
 * The automatic follow-ups to `action`:
 *  - a card entering play from anywhere else (hand, a pile, the deck) fires
 *    its certain "when this enters" effects, and its "when this is summoned"
 *    ones if it came from the hand; one leaving play (to a pile, the hand or
 *    the deck) fires its "leaves the field" ones;
 *  - a Chant cast onto the Chants stack does its certain focus gains and
 *    token conjuring.
 * Ascended clauses count when the controller's Nexus Lord is ascended.
 * Dispatched right after the action by the client that made it (store.ts),
 * so online they happen once and replay like any other action.
 */
export function etbFollowUps(prev: GameState, next: GameState, action: Action): ActionInput[] {
  // Only the tutorial: anywhere else, cards play themselves (engine/rules).
  if (!next.scripted) return [];
  if (ABILITY_ACTIONS.has(action.type)) {
    // Cards an ability put into play do what they do on entering, too.
    return Object.keys(next.cards).flatMap((id) => (prev.cards[id]?.zone !== next.cards[id].zone ? followUpsFor(prev, next, action, id) : []));
  }
  if (action.auto || (action.type !== 'MOVE_CARD' && action.type !== 'ATTACH_CARD' && action.type !== 'MOVE_TO_DECK')) return [];
  return followUpsFor(prev, next, action, action.cardId);
}

const ABILITY_ACTIONS = new Set<Action['type']>(['LORD_ABILITY', 'ANSWER_ABILITY', 'CHOOSE']);

function followUpsFor(prev: GameState, next: GameState, action: Action, cardId: string): ActionInput[] {
  const before = prev.cards[cardId];
  const after = next.cards[cardId];
  if (!before || !after || after.type === 'Token') return [];
  const entered = IN_PLAY.has(after.zone) && !IN_PLAY.has(before.zone);
  const left = IN_PLAY.has(before.zone) && !IN_PLAY.has(after.zone);
  const cast = after.type === 'Chant' && after.zone === 'chants' && before.zone !== 'chants';
  if (!entered && !left && !cast) return [];
  const ascended = isAscended(next, after.owner);
  const fx = cast ? chantEffects(after.rulesText, ascended) : etbEffects(after.rulesText, ascended, before.zone === 'hand');
  // An aura attached to the other player's creature takes that player as its
  // owner (reducer ATTACH_CARD), but whoever cast it gets its "enters" effects.
  const gainer = action.type === 'ATTACH_CARD' && !IN_PLAY.has(before.zone) ? before.owner : after.owner;
  const out: ActionInput[] = [];
  const base = { player: action.player, auto: true } as const;
  if ((entered || cast) && fx.focusOnEnter > 0) {
    out.push({ ...base, type: 'ADJUST_PLAYER_COUNTER', targetPlayer: gainer, counter: 'focus', delta: fx.focusOnEnter });
  }
  if (left && fx.focusOnLeave > 0) {
    // Whoever controlled it on the field gains it.
    out.push({ ...base, type: 'ADJUST_PLAYER_COUNTER', targetPlayer: before.owner, counter: 'focus', delta: fx.focusOnLeave });
  }
  if (entered || cast) {
    const total = fx.tokens.reduce((n, t) => n + (t.count ?? 0), 0);
    const spots = tokenPositions(cast ? null : after, total);
    let k = 0;
    fx.tokens.forEach((t) => {
      for (let i = 0; i < (t.count ?? 0); i += 1) {
        out.push(tokenAction(t.template, after.owner, action.player, { position: spots[k++], ready: t.ready, auto: true }));
      }
    });
  }
  return out;
}
