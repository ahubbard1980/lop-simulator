import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardTemplate } from '../data/placeholderCards';
import { affinityIconUrl } from '../data/affinities';
import type { Deck } from '../deck/types';
import { DECK_TARGET, SIDEBOARD_MAX } from '../deck/validate';
import { CATEGORY_LABELS, DECK_SECTIONS, cardKey, getUniversalCardIndex } from '../deck/cardPool';
import { templateToPreviewCard } from '../deck/preview';
import { CardView, getCardDims } from './CardView';
import { useDeckListing } from './deckListing';

// The game setup screen's decklist: the deck being chosen, read-only, laid
// out in the Deck Builder's sections (DeckList.tsx). Hovering a row pops
// the full card up beside the list.

const GAP = 16;
const MARGIN = 8;

interface Hover {
  key: string;
  left: number;
  top: number;
  scale: number;
}

export function SetupDeckList({ deck, emptyText }: { deck: Deck | null; emptyText: string }) {
  return (
    <aside className="setup-decklist" aria-label="Decklist">
      <div className="setup-decklist-inner">
        {deck ? <Listing deck={deck} /> : <div className="setup-decklist-empty">{emptyText}</div>}
      </div>
    </aside>
  );
}

function Listing({ deck }: { deck: Deck }) {
  const index = useMemo(() => getUniversalCardIndex(), []);
  const { lordTmpl, grouped, sideItems, artLabel } = useDeckListing(deck, index);
  const listRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const hoveredTmpl = hover ? index.get(hover.key) : undefined;

  const mainCount = deck.entries.reduce((n, e) => n + e.count, 0);
  const sideCount = sideItems.reduce((n, i) => n + i.count, 0);

  // The card goes just left of the list, level with the row, kept on screen.
  const showCard = (key: string, row: HTMLElement) => {
    const list = listRef.current?.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (!list) return;
    const base = getCardDims('xl');
    const scale = Math.min(1.15, (window.innerHeight - MARGIN * 2) / base.h);
    const { w, h } = getCardDims('xl', scale);
    const top = Math.min(Math.max(r.top + r.height / 2 - h / 2, MARGIN), window.innerHeight - h - MARGIN);
    const left = Math.max(list.left - w - GAP, MARGIN);
    setHover({ key, left, top, scale });
  };
  const hoverProps = (key: string) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showCard(key, e.currentTarget),
    onMouseLeave: () => setHover(null),
  });

  const row = (tmpl: CardTemplate, count: number, part: 'main' | 'side') => {
    const key = cardKey(tmpl);
    return (
      <div className="deck-entry-row" key={`${part}:${key}`} {...hoverProps(key)}>
        <span className="deck-entry-count">{count}</span>
        <span className="deck-entry-name">
          {tmpl.name}
          {artLabel(tmpl) && <span className="deck-entry-art"> · {artLabel(tmpl)}</span>}
        </span>
        <img className="deck-entry-affinity-icon" src={affinityIconUrl(tmpl.affinity)} alt={tmpl.affinity} title={tmpl.affinity} draggable={false} />
        {tmpl.cost !== undefined && <span className="deck-entry-cost">{tmpl.cost}</span>}
      </div>
    );
  };

  return (
    <div ref={listRef} className="setup-decklist-listing">
      <div className="setup-decklist-header">
        <span className="setup-decklist-title">{deck.name}</span>
        <span className={`setup-decklist-total${mainCount === DECK_TARGET ? ' ok' : ''}`}>
          {mainCount}/{DECK_TARGET}
        </span>
      </div>

      <div className="setup-decklist-body">
        <section className="deck-section">
          <div className="deck-section-header">
            <span>Nexus Lord</span>
          </div>
          {lordTmpl ? (
            <div className="deck-entry-row deck-lord-row" {...hoverProps(cardKey(lordTmpl))}>
              {lordTmpl.imageUrl && <img className="deck-lord-thumb" src={lordTmpl.imageUrl} alt="" draggable={false} loading="lazy" />}
              <span className="deck-entry-name">{lordTmpl.name}</span>
            </div>
          ) : (
            <div className="deck-section-empty">No Nexus Lord.</div>
          )}
        </section>

        {DECK_SECTIONS.map((cat) => {
          const items = grouped[cat];
          if (items.length === 0) return null;
          return (
            <section className="deck-section" key={cat}>
              <div className="deck-section-header">
                <span>{CATEGORY_LABELS[cat]}</span>
                <span className="deck-section-count">{items.reduce((n, i) => n + i.count, 0)}</span>
              </div>
              {items.map(({ tmpl, count }) => row(tmpl, count, 'main'))}
            </section>
          );
        })}

        {sideItems.length > 0 && (
          <section className="deck-section">
            <div className="deck-section-header">
              <span>Sideboard</span>
              <span className="deck-section-count">
                {sideCount}/{SIDEBOARD_MAX}
              </span>
            </div>
            {sideItems.map(({ tmpl, count }) => row(tmpl, count, 'side'))}
          </section>
        )}
      </div>

      {hover &&
        hoveredTmpl &&
        createPortal(
          <div className="setup-decklist-preview" style={{ left: hover.left, top: hover.top }}>
            <CardView card={templateToPreviewCard(hoveredTmpl, hover.key)} size="xl" scale={hover.scale} showCounters={false} forceUpright />
          </div>,
          document.body,
        )}
    </div>
  );
}
