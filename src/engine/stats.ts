import { isDraft } from 'immer';
import type { CardInstance, GameState, PlayerId } from './types';
import { affinityOf, isCreature, isMorphed, lordStat } from './creatureTypes';
import { isAscended } from './keywords';
import { attackIs, staticsIn, type Static } from './rules/statics';
import { countersOn, holds, inGroup, valueOf, type View } from './rules/truth';
import { plain } from './rules/words';

// A creature as it stands: its attack, defense and keywords, and what it has
// been given. Printed values, counters, "until end of turn" changes, what's
// attached to it, other permanents and both Nexus Lords all count.
//
// Nothing here knows any card by name: every always-on ability is read off
// the card's own text (rules/statics.ts). A new card worded like the others
// just works.

const inPlay = (c: CardInstance) => c.zone === 'field' || c.zone === 'leylineRow';

/** What's attached to each card, looked up once for a state. */
const attached = new WeakMap<GameState['cards'], Map<string, CardInstance[]>>();
export function attachedTo(state: GameState, id: string): CardInstance[] {
  // Partway through a change the board is still moving: look every time.
  if (isDraft(state.cards)) return Object.values(state.cards).filter((c) => c.attachedTo === id && inPlay(c));
  let map = attached.get(state.cards);
  if (!map) {
    map = new Map();
    for (const c of Object.values(state.cards)) if (c.attachedTo && inPlay(c)) map.set(c.attachedTo, [...(map.get(c.attachedTo) ?? []), c]);
    attached.set(state.cards, map);
  }
  return map.get(id) ?? [];
}

/** It has lost its abilities: nothing it prints counts. */
export function silenced(state: GameState, card: CardInstance): boolean {
  if (isMorphed(card)) return true;
  if (card.temp?.some((t) => t.silenced && (!t.whileCounter || countersOn(card, t.whileCounter) > 0))) return true;
  return attachedTo(state, card.id).some((c) => staticsIn(c.rulesText).some((s) => s.silenced));
}

/** The text that counts on a card in play: a Lord's is the side it's on. */
export const liveText = (card: CardInstance): string => (card.zone === 'nexusLord' && card.isFlipped ? card.backRulesText : card.rulesText) ?? '';

/** A player's Intelligence or Leadership: their Lord's, and whatever raises or lowers it. */
export function playerStat(state: GameState, player: PlayerId, stat: 'intelligence' | 'leadership'): number {
  let total = 0;
  const word = stat === 'intelligence' ? 'INT' : 'LDR';
  const raise = new RegExp(`Your ${word} ?is increased by (\\d+)|Increase your ${word} ?by (\\d+)\\.?\\s*(?:\\n|$)`, 'i');
  const lower = new RegExp(`Reduce their ${word} ?by (\\d+) for as long as this is on the field`, 'i');
  const use = state.turnUse?.[player];
  const printed = use?.swapped ? (stat === 'intelligence' ? 'leadership' : 'intelligence') : stat;
  for (const c of Object.values(state.cards)) {
    if (c.zone === 'nexusLord') {
      if (c.owner === player) total += lordStat(c, printed);
    } else if (inPlay(c) && c.rulesText && /\{(?:intelligence|leadership)\}/i.test(c.rulesText)) {
      const text = plain(c.rulesText);
      const m = c.owner === player ? raise.exec(text) : c.chosen === stat ? lower.exec(text) : null;
      if (m && !silenced(state, c)) total += c.owner === player ? Number(m[1] ?? m[2]) : -Number(m[1]);
    }
  }
  return Math.max(0, total + (use?.[stat] ?? 0));
}

function covers(source: CardInstance, s: Static, card: CardInstance): boolean {
  const { who } = s;
  if (who.scope === 'this') return source.id === card.id;
  if (who.scope === 'attached') return source.attachedTo === card.id && card.zone !== 'nexusLord';
  if (who.scope === 'lord') return source.attachedTo === card.id && card.zone === 'nexusLord';
  if (!isCreature(card)) return false;
  if (who.scope === 'yours' && source.owner !== card.owner) return false;
  if (who.others && source.id === card.id) return false;
  if (who.affinity && affinityOf(card) !== who.affinity) return false;
  if (who.notAffinity && affinityOf(card) === who.notAffinity) return false;
  if (who.counter && !countersOn(card, who.counter)) return false;
  if (who.chosenType && (!source.chosen || !inGroup(card, source.chosen))) return false;
  if (who.tokens && card.type !== 'Token') return false;
  return inGroup(card, who.types);
}

/** Every always-on ability in play that applies to this card right now, with the card it's on. */
export function staticsOn(state: GameState, card: CardInstance): { s: Static; source: CardInstance }[] {
  const out: { s: Static; source: CardInstance }[] = [];
  const own = !silenced(state, card);
  for (const source of Object.values(state.cards)) {
    if (!inPlay(source) && source.zone !== 'nexusLord' && source.id !== card.id) continue;
    const all = staticsIn(liveText(source));
    if (!all.length) continue;
    if (source.id === card.id ? !own : silenced(state, source)) continue;
    const v: View = { state, me: source.owner, source, on: card };
    let last = -1;
    for (const s of all) {
      if (!covers(source, s, card)) continue;
      if (s.ascended && !isAscended(state, source.owner)) continue;
      if (!s.while.every((w) => holds(v, w))) continue;
      if (s.instead && last >= 0) out.splice(last, 1);
      last = out.length;
      out.push({ s, source });
    }
  }
  return out;
}

/** Its attack and defense before anything is added: printed, or what it has become. */
function baseOf(state: GameState, card: CardInstance): [number, number] | null {
  if (isMorphed(card)) return [1, 1];
  for (const c of attachedTo(state, card.id)) {
    const becomes = staticsIn(c.rulesText).find((s) => s.becomes)?.becomes;
    if (becomes) return becomes.size;
  }
  if (card.became) return card.became.size;
  const x = attackIs(card);
  const attack = x !== null ? valueOf({ state, me: card.owner, source: card, on: card }, x) : card.power;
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
  for (const { s, source } of staticsOn(state, card)) {
    if (s.attack === undefined || s.defense === undefined) continue;
    const v: View = { state, me: source.owner, source, on: card };
    attack += s.sign[0] * valueOf(v, s.attack);
    defense += s.sign[1] * valueOf(v, s.defense);
  }
  return { attack: Math.max(0, attack), defense };
}

/** The keywords a card has right now: "Soar", "Protection 2", "Resistance 1 Divinity". The same one twice is two of it. */
export function keywordsOf(state: GameState, card: CardInstance): string[] {
  const out: string[] = [...(card.keywords ?? [])];
  for (const { s, source } of staticsOn(state, card)) {
    for (const k of s.keywords) out.push(k.endsWith(' chosen') ? k.replace(/ chosen$/, source.chosen ? ` ${source.chosen}` : ' none') : k);
  }
  for (const t of card.temp ?? []) {
    if (t.keyword) out.push(t.keyword);
    if (t.keywords) out.push(...t.keywords);
  }
  return out;
}

export const has = (state: GameState, card: CardInstance, keyword: string): boolean => keywordsOf(state, card).includes(keyword);

/** The abilities it has been given: "Enchanted creature gets … and "When this deals combat damage…"". */
export function givenTo(state: GameState, card: CardInstance): string[] {
  return [...staticsOn(state, card).flatMap(({ s }) => s.gives), ...(card.temp ?? []).flatMap((t) => t.gives ?? [])];
}

const flag = (state: GameState, card: CardInstance, name: 'unblockable' | 'cannotAttack' | 'canAttack' | 'first' | 'mutates') => staticsOn(state, card).some(({ s }) => s[name]);

export const isUnblockable = (state: GameState, card: CardInstance): boolean => flag(state, card, 'unblockable');
/** Damage has to be given to it before other blockers. */
export const takesFirst = (state: GameState, card: CardInstance): boolean => flag(state, card, 'first');
/** Puts Mutate counters on creatures instead of damaging them. */
export function mutatesInstead(state: GameState, card: CardInstance, combat: boolean): boolean {
  const all = [...staticsOn(state, card).map(({ s }) => s.mutates), ...givenTo(state, card).flatMap((text) => staticsIn(text).map((s) => s.mutates))];
  return all.some((m) => m === true || (m === 'combat' && combat));
}
export function cannotAttack(state: GameState, card: CardInstance): boolean {
  if (card.temp?.some((t) => t.cantAttack) || has(state, card, 'Guard')) return true;
  return flag(state, card, 'cannotAttack') && !flag(state, card, 'canAttack');
}

/** It's frozen: it can't use abilities of its own. */
export const isFrozen = (state: GameState, card: CardInstance): boolean => staticsOn(state, card).some(({ s }) => s.noAbilities);
/** Hunting, its spare damage goes on to the prey's controller. */
export const huntsThrough = (state: GameState, card: CardInstance): boolean => staticsOn(state, card).some(({ s }) => s.huntThrough);

/** Does it come into play ready: Rush, Prepared, or something that says so? `opener`: it was its caster's first Action. */
export function comesReady(state: GameState, card: CardInstance, opener = false): boolean {
  const words = keywordsOf(state, card);
  if (words.includes('Rush') || words.includes('Prepared')) return true;
  if (staticsOn(state, card).some(({ s }) => s.enters === 'ready')) return true;
  return opener && !silenced(state, card) && staticsIn(card.rulesText).some((s) => s.enters === 'ready' && s.while.some((w) => w.is === 'opener'));
}

/** Came into play this turn, and has no Rush: it can't attack, or exhaust for an ability of its own. */
export const isBound = (state: GameState, card: CardInstance): boolean => isCreature(card) && card.arrivedTurn === state.turn && !has(state, card, 'Rush');

/** Resistance to damage from a source of this affinity, all of it added up. */
export function resistanceOf(state: GameState, card: CardInstance, from?: string): number {
  let total = 0;
  for (const k of keywordsOf(state, card)) {
    const m = /^Resistance (\d+)(?: (\w+))?$/.exec(k);
    if (m && (!m[2] || m[2] === from)) total += Number(m[1]);
  }
  return total;
}

/** Protection on something: an enemy ability that chooses it costs this much more Resonance. */
export function protectionOf(state: GameState, card: CardInstance): number {
  if (!inPlay(card)) return 0;
  return keywordsOf(state, card).reduce((n, k) => n + Number(/^Protection (\d+)$/.exec(k)?.[1] ?? 0), 0);
}
