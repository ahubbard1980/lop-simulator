import { lordOf } from '../effects';
import { isAscended } from '../keywords';
import { lordCost } from '../options';
import { playerStat, silenced } from '../stats';
import type { CardInstance, GameState, PlayerId } from '../types';
import type { Cond, Num } from './parts';
import { partsOf } from './read';
import { readAmount, readCond } from './phrases';
import { holds, valueOf, type View } from './truth';
import { plain } from './words';

// What a card costs right now: what's printed, what its own text takes off,
// and what other cards in play do to it. Read off the wording, like
// everything else here.

const other = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

interface Less {
  n: Num;
  each?: Num;
  if?: Cond[];
  min: number;
}

const EACH: [RegExp, Num][] = [
  [/^actions? taken by the enemy this turn$/i, { of: 'enemyActions' }],
  [/^focus you (?:have )?spent this turn$/i, { of: 'focusSpent' }],
];

const read = new Map<string, Less[]>();
/** "This costs R1 less to cast for each … / if …, to a minimum of R1." */
function lessIn(text: string): Less[] {
  let out = read.get(text);
  if (out) return out;
  out = [];
  for (const m of plain(text).matchAll(/(?:\bIf ([^.\n]+?), )?\bthis costs (?:R(\d+)|X) ?less(?: to (?:cast|summon))?([^.\n]*)/gi)) {
    const rest = m[3];
    const min = Number(/to a minimum of R(\d+)/i.exec(rest)?.[1] ?? 0);
    const each = /\bfor each (.+?)(?=,|$)/i.exec(rest)?.[1].trim();
    const x = /\bwhere X is (.+?)$/i.exec(rest)?.[1].trim();
    const when = m[1] ?? /\bif (.+?)(?=,|$)/i.exec(rest)?.[1].trim();
    const cond = when ? readCond(when) : null;
    const per = each ? EACH.find(([re]) => re.test(each))?.[1] : undefined;
    const n = m[2] ? Number(m[2]) : x ? readAmount(x) : null;
    if (n === null || (when && !cond) || (each && !per)) continue;
    out.push({ n, min, ...(per ? { each: per } : {}), ...(cond ? { if: cond } : {}) });
  }
  read.set(text, out);
  return out;
}

const working = (state: GameState, find: (text: string) => boolean): CardInstance[] =>
  Object.values(state.cards).filter((c) => (c.zone === 'field' || c.zone === 'leylineRow') && !!c.rulesText && find(c.rulesText) && !silenced(state, c));

/** What this card costs this player now. `opener`: it would be their first Action of the turn. */
export function costOf(state: GameState, player: PlayerId, card: CardInstance, opener: boolean): number {
  let cost = card.cost ?? 0;
  for (const l of lessIn(card.rulesText ?? '')) {
    const v: View = { state, me: player, source: card, doing: { phase: 'announce', kind: 'spell', text: '', todo: [], plan: [], it: [], made: [], tally: {}, chose: [], opener } };
    if (l.if && !l.if.every((c) => holds(v, c))) continue;
    const less = valueOf(v, l.n) * (l.each ? valueOf(v, l.each) : 1);
    cost = Math.max(Math.min(cost, l.min), cost - less);
  }
  if (card.affinity === 'Divinity') cost -= state.turnUse?.[player]?.divineLess ?? 0;
  const floor = working(state, (t) => /Cards can.t cost less than/i.test(t)).reduce((n, c) => Math.max(n, Number(/less than \{resonance:(\d+)\}/i.exec(c.rulesText!)?.[1] ?? 0)), 0);
  return Math.max(0, floor, cost);
}

/** What Intervene adds: what's printed, or nothing when something waives it. Undefined when the card can't be used that way. */
export function interveneOf(state: GameState, player: PlayerId, card: CardInstance): { n: number; waivedBy?: string } | undefined {
  const printed = partsOf(card).intervene;
  if (card.type === 'Chant' && state.turnUse?.[player]?.nextChantQuick) return { n: 0 };
  if (printed === undefined) return undefined;
  if (card.type === 'Chant') {
    const waiver = working(state, (t) => /The first ritual with Intervene you cast each turn has Intervene/i.test(t)).find((c) => c.owner === player && !state.turnUse?.[player]?.once?.includes(`${c.id}:intervene`));
    if (waiver) return { n: 0, waivedBy: waiver.id };
  }
  return { n: printed };
}

/** How many other creature cards Reassembling it banishes. */
export function reassembleOf(state: GameState, player: PlayerId, card: CardInstance): number | undefined {
  const n = partsOf(card).reassemble;
  if (n === undefined) return undefined;
  const fewer = working(state, (t) => /Creatures with Reassemble require banishing one fewer/i.test(t)).filter((c) => c.owner === player).length;
  return Math.max(1, n - fewer);
}

/** What a Champion's Edict costs in Focus. */
export function edictCost(state: GameState, player: PlayerId, printed: number): number {
  let cost = printed;
  for (const c of working(state, (t) => /Enemy (?:edicts|ultimates)/i.test(t))) {
    if (c.owner === player) continue;
    const more = /Enemy (?:edicts|ultimates) and (?:edicts|ultimates) cost (\d+) (?:more|additional)/i.exec(c.rulesText!);
    if (more) cost += Number(more[1]);
  }
  return Math.max(1, cost);
}

/** Does this player have a Leyline that lets them cast it? */
export function hasAccess(state: GameState, player: PlayerId, card: CardInstance): boolean {
  const mine = Object.values(state.cards).filter((c) => c.owner === player && c.zone === 'leylineRow');
  if (!card.affinity || card.affinity === 'Prismatic') return mine.length > 0;
  return mine.some((l) => l.affinity === card.affinity);
}

/** "This can only be played if it shares an affinity with your Nexus Lord." */
export const wrongLord = (state: GameState, player: PlayerId, card: CardInstance): boolean =>
  /can only be played if (?:it|this) shares an affinity with your Nexus Lord/i.test(card.rulesText ?? '') && lordOf(state, player)?.affinity !== card.affinity;

export { isAscended, lordCost, other, playerStat };
