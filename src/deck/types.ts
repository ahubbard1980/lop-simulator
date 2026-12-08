import type { Affinity } from '../data/affinities';

export interface DeckEntry {
  /** cardKey(template) — affinity+name, see cardPool.ts (printed names can repeat across affinities). */
  key: string;
  count: number;
}

export interface Deck {
  name: string;
  affinity: Affinity | null;
  nexusLordName: string | null;
  /** Every non-Nexus-Lord card in the main deck (spells + Leylines together) — what's played. */
  entries: DeckEntry[];
  /**
   * Up to SIDEBOARD_MAX cards kept beside the deck (deck/validate.ts). Not
   * played — the game only shuffles `entries`. Optional: decks saved before
   * sideboards existed don't have one.
   */
  sideboard?: DeckEntry[];
}

/** A pre-built deck shipped with the game (see deck/starterDecks.ts) — always with its sideboard. */
export interface StarterDeck extends Deck {
  sideboard: DeckEntry[];
}

/** Which list of a deck a card goes in. */
export type DeckPart = 'main' | 'side';

/** A deck's sideboard (empty for one saved before sideboards existed). */
export function sideboardOf(deck: Deck): DeckEntry[] {
  return deck.sideboard ?? [];
}

/** Every card of the deck, main deck and sideboard together — for the rules that count both. */
export function allEntries(deck: Deck): DeckEntry[] {
  return [...deck.entries, ...sideboardOf(deck)];
}

export function emptyDeck(): Deck {
  return { name: 'New Deck', affinity: null, nexusLordName: null, entries: [], sideboard: [] };
}
