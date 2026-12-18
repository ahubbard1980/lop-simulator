import { nextZoneIndex, playerName, pushLog, tallyOf } from '../boardOps';
import { isAscended } from '../keywords';
import { silenced } from '../stats';
import type { CardInstance, GameState, PlayerId } from '../types';
import type { Hit } from './damage';
import { destroy } from './moves';
import type { Replacement } from './parts';
import { partsOf } from './read';
import { valueOf } from './truth';

// Two kinds of rule that aren't on the stack, but that the rules core keeps
// an eye on all the time.
//
// LINKS. Something that lasts only as long as a card stays as it is: "gain
// control of it for as long as this remains exhausted", "while that creature
// remains banished this way, this has the chosen ability", "when this becomes
// ready or leaves the field, destroy that creature". The effect is made with a
// link (GameState.links), and the state-based checks (checks.ts) end it the
// moment what it depends on stops being true.
//
// REPLACEMENTS. Something that happens in place of something else: "the first
// time each turn a source you control would inflict non-combat damage, …
// instead", "the first time this would be sacrificed, … instead". Read off the
// card into CardParts.replace, and checked at the moment they matter.
//
// Nothing here knows any card by name.

export interface Link {
  id: string;
  /** The card it depends on. */
  source: string;
  /** The card it's about. */
  card: string;
  player: PlayerId;
  /** What has to stay true, besides the source staying in play: the source exhausted, or another card banished. */
  while: 'sourceExhausted' | 'heldBanished';
  held?: string;
  /** What happens when it stops being true. */
  end: 'returnControl' | 'destroy' | 'dropTemp';
  /** In words, for the log. */
  text: string;
}

const inPlay = (c: CardInstance | undefined): c is CardInstance => !!c && (c.zone === 'field' || c.zone === 'leylineRow');

// ---------- Links ----------

/** Makes a link. Its id is what a temporary effect that lasts as long as it does points to. */
export function addLink(draft: GameState, link: Omit<Link, 'id'>): string {
  const id = `${link.source}>${link.card}>${link.end}`;
  draft.links = [...(draft.links ?? []).filter((l) => l.id !== id), { ...link, id }];
  return id;
}

/** Is what it depends on still true? */
function stands(state: GameState, l: Link): boolean {
  const source = state.cards[l.source];
  if (!inPlay(source)) return false;
  if (l.while === 'sourceExhausted') return source.exhausted;
  return state.cards[l.held ?? '']?.zone === 'banished';
}

/** A link that has run out: what it depends on changed, or what it's about has gone. */
const over = (state: GameState, l: Link) => !inPlay(state.cards[l.card]) || !stands(state, l);

export const anyLinkOver = (state: GameState): boolean => !!state.links?.some((l) => over(state, l));

/** Does something last only as long as this card stays as it is? */
export const isLinked = (state: GameState, cardId: string): boolean => !!state.links?.some((l) => l.source === cardId && !over(state, l));

/** Ends every link that has run out, and does what ending it means. */
export function endLinks(draft: GameState) {
  const done = (draft.links ?? []).filter((l) => over(draft, l));
  if (!done.length) return;
  draft.links = draft.links!.filter((l) => !done.includes(l));
  if (!draft.links.length) delete draft.links;
  for (const l of done) {
    const card = draft.cards[l.card];
    if (card?.temp) {
      card.temp = card.temp.filter((t) => t.link !== l.id);
      if (!card.temp.length) delete card.temp;
    }
    if (!inPlay(card)) continue;
    const source = draft.cards[l.source];
    const why = !inPlay(source) ? `${draft.cards[l.source]?.name ?? 'Its source'} has left the field` : l.while === 'sourceExhausted' ? `${source.name} has readied` : `${draft.cards[l.held ?? '']?.name ?? 'the banished card'} is no longer banished`;
    if (l.end === 'returnControl' && card.home && card.home !== card.owner) {
      const back = card.home;
      card.owner = back;
      delete card.home;
      card.zoneIndex = nextZoneIndex(draft, back, card.zone);
      pushLog(draft, null, `${card.name} goes back to ${playerName(draft, back)}: ${why}`);
    } else if (l.end === 'destroy') {
      pushLog(draft, null, why);
      destroy(draft, card);
    } else if (l.end === 'dropTemp') pushLog(draft, null, `${card.name} ${l.text}: ${why}`);
  }
}

// ---------- Replacements ----------

const replacements = (card: CardInstance): readonly Replacement[] => partsOf(card).replace ?? [];

/** A card of this player's that would change their non-combat damage, if it still can this turn. */
export function damageSwapFor(state: GameState, player: PlayerId): { card: CardInstance; r: Extract<Replacement, { would: 'damage' }>; key: string } | null {
  for (const card of Object.values(state.cards)) {
    if (card.owner !== player || !inPlay(card) || !card.rulesText || silenced(state, card)) continue;
    const i = replacements(card).findIndex((r) => r.would === 'damage');
    if (i < 0) continue;
    const r = replacements(card)[i] as Extract<Replacement, { would: 'damage' }>;
    const key = `${card.id}:replace${i}`;
    if (r.once && state.turnUse?.[player]?.once?.includes(key)) continue;
    return { card, r, key };
  }
  return null;
}

/** "The first time each turn": it has had its first time. */
export function spendSwap(draft: GameState, player: PlayerId, key: string) {
  const use = tallyOf(draft, player);
  if (!use.once?.includes(key)) (use.once ??= []).push(key);
}

/** What the damage comes to instead. */
export const swapAmount = (state: GameState, swap: { card: CardInstance; r: Extract<Replacement, { would: 'damage' }> }): number => valueOf({ state, me: swap.card.owner, source: swap.card }, swap.r.n);

/**
 * Damage not dealt through a card's own resolving (a Lord's ability, say):
 * there's no moment to ask in, so a "you may" replacement is used when it's
 * plainly what its player wants — more damage, all of it to the enemy.
 */
export function swapDamage(draft: GameState, hits: Hit[]): Hit[] {
  return hits.map((h) => {
    if (h.combat || h.decided || h.n <= 0) return h;
    const swap = damageSwapFor(draft, h.by);
    if (!swap || swap.r.combat) return h;
    spendSwap(draft, h.by, swap.key);
    const n = swapAmount(draft, swap);
    const theirs = draft.cards[h.to]?.owner !== h.by;
    if (swap.r.may && !(theirs && n > h.n)) return h;
    pushLog(draft, h.by, `${swap.card.name}: ${n} damage instead of ${h.n}`);
    return { ...h, n, decided: true };
  });
}

/** "The first time this would be sacrificed, … instead." True if it was. */
export function sacrificeInstead(draft: GameState, card: CardInstance): boolean {
  const list = replacements(card);
  for (const [i, r] of list.entries()) {
    if (r.would !== 'sacrifice') continue;
    const key = `sacrifice${i}`;
    if (r.first && card.spent?.includes(key)) continue;
    if (r.ascended && !isAscended(draft, card.owner)) continue;
    (card.spent ??= []).push(key);
    for (const e of r.does) if (e.do === 'resetModes') delete card.used;
    pushLog(draft, card.owner, `${card.name} isn't sacrificed: ${r.text.replace(/^The first time this would be sacrificed, /i, '').replace(/ instead$/i, '')}`);
    return true;
  }
  return false;
}
