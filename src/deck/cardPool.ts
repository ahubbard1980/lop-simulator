import type { Affinity } from '../data/affinities';
import { AFFINITIES } from '../data/affinities';
import type { CardTemplate } from '../data/placeholderCards';
import type { CardType } from '../engine/types';
import { getSpellPool, getLeylinePool, getNexusLordTemplates } from '../data/cardPools';
import { allEntries, type Deck } from './types';

export type DeckBuilderCategory = 'nexusLords' | 'creatures' | 'chants' | 'enchantments' | 'leylines';

export const CATEGORY_LABELS: Record<DeckBuilderCategory, string> = {
  nexusLords: 'Nexus Lords',
  creatures: 'Creatures',
  chants: 'Chants',
  enchantments: 'Enchantments',
  leylines: 'Leylines',
};

// Deck-list section grouping mirrors the browse-filter grouping, in this
// display order.
export const DECK_SECTIONS: DeckBuilderCategory[] = ['creatures', 'chants', 'enchantments', 'leylines'];

const CATEGORY_BY_TYPE: Record<CardType, DeckBuilderCategory | null> = {
  Creature: 'creatures',
  Champion: 'creatures',
  Ancient: 'creatures',
  Chant: 'chants',
  Enchantment: 'enchantments',
  'Ancient Enchantment': 'enchantments',
  Relic: 'enchantments',
  'Ancient Relic': 'enchantments',
  Leyline: 'leylines',
  NexusLord: 'nexusLords',
  Token: null, // Tokens aren't deckable — conjured in-game only.
};

export function categoryOf(type: CardType): DeckBuilderCategory | null {
  return CATEGORY_BY_TYPE[type];
}

// A basic Leyline (no rarity emblem) is exempt from the max-copies rule —
// a deck needs many copies of it to fill 20 Leyline slots, and each
// affinity's basic can be printed in several arts.
export function isBasicLeyline(card: CardTemplate): boolean {
  return card.type === 'Leyline' && card.rarity === undefined;
}

// Some printed names repeat across affinities (e.g. both Prismatic and
// Primal print a "Leyline of Convergence"). Deck entries and lookup maps
// need a stable, always-unique identifier, so every card is keyed by
// affinity+name rather than name alone. A name can also be printed more
// than once within an affinity (alternate arts — see CardTemplate.artId),
// and each printing is its own deck entry so a deck remembers which art it
// runs; those carry a third "::art-…" segment. The first printing keeps the
// plain two-part key.
export function cardKey(card: CardTemplate): string {
  return card.artId ? `${printedKey(card)}::${card.artId}` : printedKey(card);
}

// The card as a rules object, ignoring which art — copy limits count every
// art of a name together.
export function printedKey(card: CardTemplate): string {
  return `${card.affinity}::${card.name}`;
}

// Every printing (art) of each card, grouped by printedKey — the first
// printing (no artId, the plain key saved decks use) first, the rest in
// pool order. "Art 1", "Art 2"… in the deck builder follow this order.
export function groupPrintings(cards: Iterable<CardTemplate>): Map<string, CardTemplate[]> {
  const groups = new Map<string, CardTemplate[]>();
  for (const card of cards) {
    const key = printedKey(card);
    groups.set(key, [...(groups.get(key) ?? []), card]);
  }
  groups.forEach((list) => list.sort((a, b) => Number(!!a.artId) - Number(!!b.artId)));
  return groups;
}

// Every printed Nexus Lord, spell, and Leyline across all six affinities,
// keyed by cardKey — the deck's single source of truth for "what card does
// this entry refer to", since a deck's entries may span more than one
// affinity (see getSplashAffinity).
export function getUniversalCardIndex(): Map<string, CardTemplate> {
  const all: CardTemplate[] = AFFINITIES.flatMap((a) => [...getNexusLordTemplates(a), ...getSpellPool(a), ...getLeylinePool(a)]);
  return new Map(all.map((c) => [cardKey(c), c]));
}

// Leylines aren't restricted to the deck's affinities — any printed Leyline
// is legal in any deck, splash or not.
export function getAllLeylines(): CardTemplate[] {
  return AFFINITIES.flatMap((a) => getLeylinePool(a));
}

// Spells (Creature/Champion/Ancient/Chant/Enchantment/etc.) from just the
// given affinities, narrowed to one browse category.
export function getSpellPoolFiltered(affinities: Affinity[], category: DeckBuilderCategory): CardTemplate[] {
  return affinities.flatMap((a) => getSpellPool(a)).filter((c) => categoryOf(c.type) === category);
}

// A deck may run spells (Creatures/Chants/Enchantments) from its Nexus
// Lord's affinity plus at most one more — a "splash". The splash affinity
// isn't chosen up front; it's locked in by whichever off-primary-affinity
// spell the player adds first, and stays locked until every card of that
// affinity is removed again.
//
// Prismatic spells are colorless in this sense: legal in any deck, and they
// never use up (or lock in) the splash — same as Leylines.
export const SPLASH_FREE_AFFINITY: Affinity = 'Prismatic';

export function getSplashAffinity(deck: Deck, index: Map<string, CardTemplate>): Affinity | null {
  if (!deck.affinity) return null;
  // The sideboard counts too: it shares the deck's one splash.
  for (const entry of allEntries(deck)) {
    const tmpl = index.get(entry.key);
    if (!tmpl || tmpl.type === 'Leyline' || tmpl.affinity === SPLASH_FREE_AFFINITY) continue;
    if (tmpl.affinity !== deck.affinity) return tmpl.affinity;
  }
  return null;
}

// Which affinities' spells are legal given a primary and its (possibly not
// yet chosen) splash: every affinity until a splash is locked in, then the
// primary, the splash and Prismatic.
export function allowedSpellAffinities(primary: Affinity, splash: Affinity | null): Affinity[] {
  return splash ? [...new Set<Affinity>([primary, splash, SPLASH_FREE_AFFINITY])] : AFFINITIES;
}

/**
 * The affinities of the deck's spells (main deck and sideboard), in the
 * order they first appear — Leylines and Prismatic spells don't have one in
 * this sense. At most two in a legal deck: the Lord's and its splash.
 */
export function deckSpellAffinities(deck: Deck, index: Map<string, CardTemplate>): Affinity[] {
  const seen: Affinity[] = [];
  for (const entry of allEntries(deck)) {
    const tmpl = index.get(entry.key);
    if (!tmpl || tmpl.type === 'Leyline' || tmpl.type === 'NexusLord' || tmpl.affinity === SPLASH_FREE_AFFINITY) continue;
    if (!seen.includes(tmpl.affinity)) seen.push(tmpl.affinity);
  }
  return seen;
}

// Which affinities are legal for spells right now. With a Nexus Lord: its
// affinity plus the splash, as above. Without one yet, cards can still go
// in — from any affinity until two are in the deck, then just those two
// (and Prismatic); the Lord picked later has to be one of them.
export function getAllowedSpellAffinities(deck: Deck, index: Map<string, CardTemplate>): Affinity[] {
  if (deck.affinity) return allowedSpellAffinities(deck.affinity, getSplashAffinity(deck, index));
  const affs = deckSpellAffinities(deck, index);
  return affs.length >= 2 ? [affs[0], affs[1], SPLASH_FREE_AFFINITY] : AFFINITIES;
}

// Which affinities a Nexus Lord can be picked from: one that matches the
// deck — an affinity its spells already use, or the current Lord's. With no
// spells in it yet, any Lord.
export function getAllowedLordAffinities(deck: Deck, index: Map<string, CardTemplate>): Affinity[] {
  const affs = deckSpellAffinities(deck, index);
  if (affs.length === 0) return AFFINITIES;
  return [...new Set<Affinity>([...(deck.affinity ? [deck.affinity] : []), ...affs])];
}

// Cheap subsequence-based fuzzy match: every character of the query must
// appear in the target in order (not necessarily contiguous), case
// insensitive. Good enough for a card-name search box without pulling in a
// dependency.
export function fuzzyMatch(query: string, target: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t.includes(q)) return true;
  let qi = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++;
  }
  return qi === q.length;
}
