import { useMemo, useState } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import { affinityIconUrl } from '../data/affinities';
import { sideboardOf, type Deck, type DeckPart } from '../deck/types';
import type { DeckValidation } from '../deck/validate';
import { DECK_TARGET, SIDEBOARD_MAX } from '../deck/validate';
import { CATEGORY_LABELS, DECK_SECTIONS, cardKey, categoryOf, groupPrintings, printedKey, type DeckBuilderCategory } from '../deck/cardPool';
import { templateToPreviewCard } from '../deck/preview';
import { CardView } from './CardView';
import { ZoneCorners } from './ZoneCorners';

interface DeckListProps {
  deck: Deck;
  validation: DeckValidation;
  /** Every printed card, keyed by cardKey() — deck entries can span the primary affinity plus a splash. */
  index: Map<string, CardTemplate>;
  onRenameDeck: (name: string) => void;
  onAdd: (key: string, part: DeckPart) => void;
  onRemove: (key: string, part: DeckPart) => void;
  /** Moves one copy from `from` to the other list. */
  onMove: (key: string, from: DeckPart) => void;
  onClearLord: () => void;
}

export function DeckList({ deck, validation, index, onRenameDeck, onAdd, onRemove, onMove, onClearLord }: DeckListProps) {
  const lordTmpl = deck.nexusLordName && deck.affinity ? index.get(`${deck.affinity}::${deck.nexusLordName}`) : undefined;

  // Rows here are plain text — hovering pops the real card art up next to
  // the panel so you can actually read what it does without leaving the
  // list. Unlike the in-game hover preview (Board.tsx), rows don't overlap
  // or rescale, so plain enter/leave events are reliable here.
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const hoveredTmpl = hoveredKey ? index.get(hoveredKey) : undefined;

  // Cards printed in more than one art label each row "Art N" (same
  // numbering as the browser's art picker) so mixed arts are distinguishable.
  const printings = useMemo(() => groupPrintings(index.values()), [index]);
  const artIndex = (tmpl: CardTemplate): number => (printings.get(printedKey(tmpl)) ?? []).indexOf(tmpl);
  const artLabel = (tmpl: CardTemplate): string | null =>
    (printings.get(printedKey(tmpl))?.length ?? 0) > 1 ? `Art ${artIndex(tmpl) + 1}` : null;

  const byCardOrder = (a: { tmpl: CardTemplate }, b: { tmpl: CardTemplate }) =>
    a.tmpl.affinity.localeCompare(b.tmpl.affinity) || a.tmpl.name.localeCompare(b.tmpl.name) || artIndex(a.tmpl) - artIndex(b.tmpl);

  const grouped: Record<DeckBuilderCategory, { tmpl: CardTemplate; count: number }[]> = {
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

  // The sideboard is one list, in the same order as the deck's sections.
  const sectionRank = (tmpl: CardTemplate) => DECK_SECTIONS.indexOf(categoryOf(tmpl.type) ?? 'creatures');
  const sideItems = sideboardOf(deck)
    .flatMap((entry) => {
      const tmpl = index.get(entry.key);
      return tmpl ? [{ tmpl, count: entry.count }] : [];
    })
    .sort((a, b) => sectionRank(a.tmpl) - sectionRank(b.tmpl) || byCardOrder(a, b));

  const row = (tmpl: CardTemplate, count: number, part: DeckPart) => {
    const key = cardKey(tmpl);
    const toSide = part === 'main';
    const moveBlocked = toSide && validation.sideboardCount >= SIDEBOARD_MAX;
    return (
      <div
        className="deck-entry-row"
        key={`${part}:${key}`}
        title={tmpl.affinity}
        onMouseEnter={() => setHoveredKey(key)}
        onMouseLeave={() => setHoveredKey(null)}
      >
        <span className="deck-entry-count">{count}</span>
        <span className="deck-entry-name">
          {tmpl.name}
          {artLabel(tmpl) && <span className="deck-entry-art"> · {artLabel(tmpl)}</span>}
        </span>
        <img className="deck-entry-affinity-icon" src={affinityIconUrl(tmpl.affinity)} alt={tmpl.affinity} draggable={false} />
        {tmpl.cost !== undefined && <span className="deck-entry-cost">{tmpl.cost}</span>}
        <div className="deck-entry-controls">
          <button onClick={() => onAdd(key, part)} aria-label={`Add one ${tmpl.name}`}>
            +
          </button>
          <button onClick={() => onRemove(key, part)} aria-label={`Remove one ${tmpl.name}`}>
            −
          </button>
          <button
            className="deck-entry-move"
            onClick={() => onMove(key, part)}
            disabled={moveBlocked}
            title={toSide ? (moveBlocked ? 'The sideboard is full' : 'Move one to the sideboard') : 'Move one to the main deck'}
            aria-label={toSide ? `Move one ${tmpl.name} to the sideboard` : `Move one ${tmpl.name} to the main deck`}
          >
            {toSide ? '↓' : '↑'}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="deck-list">
      <ZoneCorners />
      <div className="deck-list-header">
        <input
          className="deck-name-input"
          value={deck.name}
          onChange={(e) => onRenameDeck(e.target.value)}
          placeholder="Deck Name"
        />
        <span className={`deck-total-badge${validation.totalCount === DECK_TARGET ? ' ok' : ''}`}>
          {validation.totalCount}/{DECK_TARGET}
        </span>
      </div>

      {/* Where a card clicked in the browser goes. */}
      <div className="deck-click-hint">
        <span>
          <b>Left-click</b> Main Deck <span className="deck-target-count">{validation.totalCount}/{DECK_TARGET}</span>
        </span>
        <span>
          <b>Right-click</b> Sideboard{' '}
          <span className={`deck-target-count${validation.sideboardCount > SIDEBOARD_MAX ? ' over' : ''}`}>
            {validation.sideboardCount}/{SIDEBOARD_MAX}
          </span>
        </span>
      </div>

      <div className="deck-list-body">
        <section className="deck-section">
          <div className="deck-section-header">
            <span>Nexus Lord</span>
            <span className={`deck-section-count${deck.nexusLordName ? ' ok' : ''}`}>{deck.nexusLordName ? 1 : 0}/1</span>
          </div>
          {lordTmpl ? (
            <div
              className="deck-entry-row deck-lord-row"
              onMouseEnter={() => setHoveredKey(cardKey(lordTmpl))}
              onMouseLeave={() => setHoveredKey(null)}
            >
              {lordTmpl.imageUrl && <img className="deck-lord-thumb" src={lordTmpl.imageUrl} alt={lordTmpl.name} draggable={false} loading="lazy" />}
              <span className="deck-entry-name">{lordTmpl.name}</span>
              <div className="deck-entry-controls">
                <button onClick={onClearLord}>−</button>
              </div>
            </div>
          ) : (
            <div className="deck-section-empty">Pick a Nexus Lord from the browser.</div>
          )}
        </section>

        {DECK_SECTIONS.map((cat) => {
          const items = grouped[cat];
          const total = items.reduce((sum, i) => sum + i.count, 0);
          return (
            <section className="deck-section" key={cat}>
              <div className="deck-section-header">
                <span>{CATEGORY_LABELS[cat]}</span>
                <span className="deck-section-count">{total}</span>
              </div>
              {items.length === 0 ? (
                <div className="deck-section-empty">No {CATEGORY_LABELS[cat].toLowerCase()} yet.</div>
              ) : (
                items.map(({ tmpl, count }) => row(tmpl, count, 'main'))
              )}
            </section>
          );
        })}

        <section className="deck-section deck-sideboard-section">
          <div className="deck-section-header">
            <span>Sideboard</span>
            <span
              className={`deck-section-count${validation.sideboardCount === SIDEBOARD_MAX ? ' ok' : ''}${validation.sideboardCount > SIDEBOARD_MAX ? ' over' : ''}`}
            >
              {validation.sideboardCount}/{SIDEBOARD_MAX}
            </span>
          </div>
          {sideItems.length === 0 ? (
            <div className="deck-section-empty">
              No sideboard cards yet — right-click a card in the browser to add it, or move cards down with ↓.
            </div>
          ) : (
            sideItems.map(({ tmpl, count }) => row(tmpl, count, 'side'))
          )}
        </section>
      </div>

      {hoveredTmpl && (
        <div className="deck-hover-preview">
          <CardView card={templateToPreviewCard(hoveredTmpl, hoveredKey!)} size="xl" scale={1.3} showCounters={false} forceUpright />
        </div>
      )}
    </div>
  );
}
