import { useState, type CSSProperties, type RefObject } from 'react';
import type { Affinity } from '../data/affinities';
import type { CardTemplate } from '../data/placeholderCards';
import type { Deck, DeckPart } from '../deck/types';
import type { DeckValidation } from '../deck/validate';
import { DECK_TARGET, SIDEBOARD_MAX } from '../deck/validate';
import { CATEGORY_LABELS, DECK_SECTIONS, cardKey } from '../deck/cardPool';
import { artFocus } from '../deck/artFocus';
import { templateToPreviewCard } from '../deck/preview';
import { tintOf, type Lord } from '../play/lords';
import { Icon, Sigil } from '../play/Symbols';
import { hoverSoundFor } from '../audio/sfx';
import { CardView } from './CardView';
import { countListed, useDeckListing } from './deckListing';

interface DeckListProps {
  deck: Deck;
  lord: Lord | null;
  splashAffinity: Affinity | null;
  validation: DeckValidation;
  /** Every printed card, keyed by cardKey() — deck entries can span the primary affinity plus a splash. */
  index: Map<string, CardTemplate>;
  /** The list on show (and the one a click in the browser adds to). */
  part: DeckPart;
  nameRef: RefObject<HTMLInputElement | null>;
  onPartChange: (part: DeckPart) => void;
  onRenameDeck: (name: string) => void;
  onAdd: (key: string, part: DeckPart) => void;
  onRemove: (key: string, part: DeckPart) => void;
  /** Moves one copy from `from` to the other list. */
  onMove: (key: string, from: DeckPart) => void;
  onInspect: (tmpl: CardTemplate) => void;
  onChangeLord: () => void;
  onClearLord: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onStartOver: () => void;
  saving: boolean;
  onSaveAndUse: () => void;
}

/** What the deck still needs, or that it's ready. */
function deckStatus(deck: Deck, splash: Affinity | null, v: DeckValidation): string {
  if (v.valid)
    return v.sideboardCount === SIDEBOARD_MAX
      ? `${DECK_TARGET} main · ${SIDEBOARD_MAX} sideboard · Ready for play`
      : `Ready for play · ${SIDEBOARD_MAX - v.sideboardCount} more for a full sideboard`;
  if (!deck.nexusLordName) return v.totalCount + v.sideboardCount === 0 ? 'Pick a Lord to start building.' : 'Pick a Lord to finish this deck.';
  const missing = DECK_TARGET - v.totalCount;
  // The size is the last rule checked: any error before it needs fixing first.
  if (v.errors.length > 1 || missing === 0) return v.errors[0];
  const affinities = splash ? `${deck.affinity} + ${splash}` : deck.affinity;
  return missing > 0 ? `${affinities} · ${missing} more for a full deck` : `${affinities} · ${-missing} over ${DECK_TARGET}`;
}

export function DeckList({
  deck,
  lord,
  splashAffinity,
  validation,
  index,
  part,
  nameRef,
  onPartChange,
  onRenameDeck,
  onAdd,
  onRemove,
  onMove,
  onInspect,
  onChangeLord,
  onClearLord,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onStartOver,
  saving,
  onSaveAndUse,
}: DeckListProps) {
  // Sections, sort order and "Art N" labels (for cards printed in more than
  // one art, numbered as in the browser's art picker).
  const { lordTmpl, sections, artLabel } = useDeckListing(deck, index);

  // Hovering a row pops the real card up next to the panel so you can read
  // what it does without leaving the list. Unlike the in-game hover preview
  // (Board.tsx), rows don't overlap or rescale, so plain enter/leave events
  // are reliable here.
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const hovered = hoveredKey ? index.get(hoveredKey) : undefined;

  const zones: { id: DeckPart; label: string; count: number; max: number }[] = [
    { id: 'main', label: 'Main deck', count: validation.totalCount, max: DECK_TARGET },
    { id: 'side', label: 'Sideboard', count: validation.sideboardCount, max: SIDEBOARD_MAX },
  ];
  const toSide = part === 'main';
  const moveBlocked = toSide && validation.sideboardCount >= SIDEBOARD_MAX;

  const row = (tmpl: CardTemplate, count: number) => {
    const key = cardKey(tmpl);
    const label = artLabel(tmpl);
    const [x, y, zoom] = artFocus(key);
    const title = label ? `${tmpl.name} · ${label}` : tmpl.name;
    return (
      <div
        className="ed-line"
        key={key}
        style={{ '--pl-tint': tintOf(tmpl.affinity) } as CSSProperties}
        onMouseEnter={() => setHoveredKey(key)}
      >
        <span className="ed-strip" aria-hidden="true" style={{ '--x': x / 100, '--y': `-${y}%`, '--zoom': zoom } as CSSProperties}>
          <img src={tmpl.imageUrl} alt="" draggable={false} />
        </span>
        <button type="button" className="ed-rowname" onClick={() => onInspect(tmpl)}>
          <b>{count}</b>
          <span>{title}</span>
          <span className="pl-mark" style={{ '--pl-tone': tintOf(tmpl.affinity) } as CSSProperties} role="img" aria-label={tmpl.affinity} title={tmpl.affinity}>
            <Sigil affinity={tmpl.affinity} />
          </span>
          <em>{tmpl.cost ?? ''}</em>
        </button>
        <button type="button" className="ed-adjust" data-sfx="none" title="Remove one" aria-label={`Remove one ${title}`} onClick={() => onRemove(key, part)}>
          −
        </button>
        <button type="button" className="ed-adjust" data-sfx="none" title="Add one" aria-label={`Add one ${title}`} onClick={() => onAdd(key, part)}>
          +
        </button>
        <button
          type="button"
          className="ed-adjust"
          data-sfx="none"
          disabled={moveBlocked}
          title={toSide ? (moveBlocked ? 'The sideboard is full' : 'Move one to the sideboard') : 'Move one to the main deck'}
          aria-label={`Move one ${title} to the ${toSide ? 'sideboard' : 'main deck'}`}
          onClick={() => onMove(key, part)}
        >
          <Icon name="swap" />
        </button>
      </div>
    );
  };

  return (
    <aside className="ed-aside" aria-label="Current deck">
      <div className="ed-decktop">
        <label className="ed-title">
          <Icon name="write" />
          <input
            ref={nameRef}
            type="text"
            maxLength={60}
            aria-label="Deck name"
            placeholder="Deck name"
            autoComplete="off"
            value={deck.name}
            onChange={(e) => onRenameDeck(e.target.value)}
          />
        </label>

        {lord && lordTmpl ? (
          <div
            className="ed-hero"
            style={
              {
                '--pl-art': `url("${lord.art ?? lordTmpl.imageUrl}")`,
                '--pl-face': `${lord.look.focal}%`,
                '--pl-light': lord.tint,
              } as CSSProperties
            }
          >
            <button type="button" className="ed-about" aria-label={`Inspect ${lord.fullName}`} onClick={() => onInspect(lordTmpl)}
              onMouseEnter={() => setHoveredKey(cardKey(lordTmpl))}
              onMouseLeave={() => setHoveredKey(null)}
            >
              <small>
                <span className="pl-mark" style={{ '--pl-tone': lord.tint } as CSSProperties}>
                  <Sigil affinity={lord.affinity} />
                </span>
                {lord.affinity}
              </small>
              <b>{lord.name}</b>
              <span>{lord.epithet}</span>
            </button>
            <button type="button" className="ed-mini" title="Change Nexus Lord" aria-label="Change Nexus Lord" onClick={onChangeLord}>
              <Icon name="swap" />
            </button>
            <button type="button" className="ed-mini" title="Remove Nexus Lord" aria-label="Remove Nexus Lord" onClick={onClearLord}>
              <Icon name="close" />
            </button>
          </div>
        ) : (
          <button type="button" className="ed-pick" onClick={onChangeLord}>
            <img src="/play/crest.svg" alt="" />
            <span>Choose a Nexus Lord</span>
          </button>
        )}

        <div className="ed-zones" role="group" aria-label="Deck section" onPointerOver={hoverSoundFor}>
          {zones.map((z) => (
            <button key={z.id} type="button" aria-pressed={part === z.id} onClick={() => onPartChange(z.id)}>
              {z.label}{' '}
              <b className={z.count > z.max ? 'ed-over' : undefined}>
                {z.count}/{z.max}
              </b>
            </button>
          ))}
        </div>
      </div>

      <div className="ed-list" key={part} tabIndex={0} aria-label="Deck cards" onMouseLeave={() => setHoveredKey(null)}>
        {DECK_SECTIONS.map((cat) => {
          const cards = sections[part][cat];
          return (
            <section key={cat}>
              <h4>
                {CATEGORY_LABELS[cat]}
                <i />
                <b>{countListed(cards)}</b>
              </h4>
              {cards.map(({ tmpl, count }) => row(tmpl, count))}
            </section>
          );
        })}
      </div>

      <div className="ed-bottom" onPointerOver={hoverSoundFor}>
        <div className="ed-tools ed-history">
          <button type="button" disabled={!canUndo} onClick={onUndo}>
            <Icon name="undo" />
            <span>Undo</span>
          </button>
          <button type="button" disabled={!canRedo} onClick={onRedo}>
            <Icon name="redo" />
            <span>Redo</span>
          </button>
          <button type="button" onClick={onStartOver}>
            <Icon name="turn" />
            <span>Start Over</span>
          </button>
        </div>
        <div className="ed-valid" role="status">
          {deckStatus(deck, splashAffinity, validation)}
        </div>
        <button type="button" className="pl-primary" disabled={saving || !validation.valid || !deck.name.trim()} onClick={onSaveAndUse}>
          <Icon name="blade" />
          Save &amp; Use Deck
        </button>
      </div>

      {hovered && (
        <div className="ed-hover">
          <CardView card={templateToPreviewCard(hovered, hoveredKey!)} size="xl" scale={1.3} showCounters={false} forceUpright />
        </div>
      )}
    </aside>
  );
}
