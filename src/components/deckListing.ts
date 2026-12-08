import { useMemo } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import { sideboardOf, type Deck } from '../deck/types';
import { DECK_SECTIONS, categoryOf, groupPrintings, printedKey, type DeckBuilderCategory } from '../deck/cardPool';

// A deck laid out the way the Deck Builder lists it (DeckList.tsx) — also
// used read-only by the game setup screen's decklist (SetupDeckList.tsx).

export interface ListedCard {
  tmpl: CardTemplate;
  count: number;
}

export interface DeckListing {
  lordTmpl: CardTemplate | undefined;
  /** The main deck, by section, each sorted by affinity, then name, then art. */
  grouped: Record<DeckBuilderCategory, ListedCard[]>;
  /** The sideboard, one list in the same order as the deck's sections. */
  sideItems: ListedCard[];
  /** "Art N" for a card printed in more than one art (the browser's numbering), else null. */
  artLabel: (tmpl: CardTemplate) => string | null;
}

export function useDeckListing(deck: Deck, index: Map<string, CardTemplate>): DeckListing {
  const printings = useMemo(() => groupPrintings(index.values()), [index]);
  const artIndex = (tmpl: CardTemplate): number => (printings.get(printedKey(tmpl)) ?? []).indexOf(tmpl);
  const artLabel = (tmpl: CardTemplate): string | null =>
    (printings.get(printedKey(tmpl))?.length ?? 0) > 1 ? `Art ${artIndex(tmpl) + 1}` : null;

  const byCardOrder = (a: ListedCard, b: ListedCard) =>
    a.tmpl.affinity.localeCompare(b.tmpl.affinity) || a.tmpl.name.localeCompare(b.tmpl.name) || artIndex(a.tmpl) - artIndex(b.tmpl);

  const grouped: Record<DeckBuilderCategory, ListedCard[]> = {
    nexusLords: [],
    creatures: [],
    chants: [],
    enchantments: [],
    leylines: [],
  };
  deck.entries.forEach((entry) => {
    const tmpl = index.get(entry.key);
    if (!tmpl) return;
    const cat = categoryOf(tmpl.type);
    if (!cat) return;
    grouped[cat].push({ tmpl, count: entry.count });
  });
  (Object.keys(grouped) as DeckBuilderCategory[]).forEach((cat) => {
    grouped[cat].sort(byCardOrder);
  });

  const sectionRank = (tmpl: CardTemplate) => DECK_SECTIONS.indexOf(categoryOf(tmpl.type) ?? 'creatures');
  const sideItems = sideboardOf(deck)
    .flatMap((entry) => {
      const tmpl = index.get(entry.key);
      return tmpl ? [{ tmpl, count: entry.count }] : [];
    })
    .sort((a, b) => sectionRank(a.tmpl) - sectionRank(b.tmpl) || byCardOrder(a, b));

  const lordTmpl = deck.nexusLordName && deck.affinity ? index.get(`${deck.affinity}::${deck.nexusLordName}`) : undefined;

  return { lordTmpl, grouped, sideItems, artLabel };
}
