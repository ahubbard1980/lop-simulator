import { useMemo } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import { sideboardOf, type Deck, type DeckEntry, type DeckPart } from '../deck/types';
import { categoryOf, groupPrintings, printedKey, type DeckBuilderCategory } from '../deck/cardPool';

// A deck laid out in sections, as the Deck Builder lists it (DeckList.tsx) —
// also used read-only by the setup screen's decklist (play/DecklistDialog.tsx).

export interface ListedCard {
  tmpl: CardTemplate;
  count: number;
}

/** Cards by section, each sorted by cost, then name, then art. */
export type ListedSections = Record<DeckBuilderCategory, ListedCard[]>;

export interface DeckListing {
  lordTmpl: CardTemplate | undefined;
  sections: Record<DeckPart, ListedSections>;
  totals: Record<DeckPart, number>;
  /** "Art N" for a card printed in more than one art (the browser's numbering), else null. */
  artLabel: (tmpl: CardTemplate) => string | null;
}

export function countListed(cards: ListedCard[]): number {
  return cards.reduce((n, c) => n + c.count, 0);
}

export function useDeckListing(deck: Deck, index: Map<string, CardTemplate>): DeckListing {
  const printings = useMemo(() => groupPrintings(index.values()), [index]);
  const artIndex = (tmpl: CardTemplate): number => (printings.get(printedKey(tmpl)) ?? []).indexOf(tmpl);
  const artLabel = (tmpl: CardTemplate): string | null =>
    (printings.get(printedKey(tmpl))?.length ?? 0) > 1 ? `Art ${artIndex(tmpl) + 1}` : null;

  const byCardOrder = (a: ListedCard, b: ListedCard) =>
    (a.tmpl.cost ?? 0) - (b.tmpl.cost ?? 0) || a.tmpl.name.localeCompare(b.tmpl.name) || artIndex(a.tmpl) - artIndex(b.tmpl);

  const group = (entries: DeckEntry[]): ListedSections => {
    const sections: ListedSections = { nexusLords: [], creatures: [], chants: [], enchantments: [], leylines: [] };
    entries.forEach((entry) => {
      const tmpl = index.get(entry.key);
      const cat = tmpl && categoryOf(tmpl.type);
      if (tmpl && cat) sections[cat].push({ tmpl, count: entry.count });
    });
    Object.values(sections).forEach((cards) => cards.sort(byCardOrder));
    return sections;
  };
  const total = (entries: DeckEntry[]) => entries.reduce((n, e) => n + e.count, 0);

  return {
    lordTmpl: deck.nexusLordName && deck.affinity ? index.get(`${deck.affinity}::${deck.nexusLordName}`) : undefined,
    sections: { main: group(deck.entries), side: group(sideboardOf(deck)) },
    totals: { main: total(deck.entries), side: total(sideboardOf(deck)) },
    artLabel,
  };
}
