import { useMemo, useState } from 'react';
import { countListed, useDeckListing } from '../components/deckListing';
import type { CardTemplate } from '../data/placeholderCards';
import { CATEGORY_LABELS, DECK_SECTIONS, cardKey, deckSpellAffinities, getUniversalCardIndex } from '../deck/cardPool';
import type { Deck, DeckPart } from '../deck/types';
import { CardFit } from './CardFit';
import { Dialog } from './Dialog';
import { tintOf } from './lords';
import { Icon, Sigil } from './Symbols';

interface DecklistDialogProps {
  deck: Deck;
  title: string;
  /** "Edit a Copy" for a starter deck, "Edit Deck" for the player's own. */
  editLabel: string;
  onEdit: () => void;
  onClose: () => void;
}

const PARTS: { part: DeckPart; label: string }[] = [
  { part: 'main', label: 'Main deck' },
  { part: 'side', label: 'Sideboard' },
];

/** The chosen deck, read-only. The card on the left follows the row under the mouse. */
export function DecklistDialog({ deck, title, editLabel, onEdit, onClose }: DecklistDialogProps) {
  const index = useMemo(() => getUniversalCardIndex(), []);
  const { lordTmpl, sections, totals, artLabel } = useDeckListing(deck, index);
  const [part, setPart] = useState<DeckPart>('main');
  const [hovered, setHovered] = useState<CardTemplate | null>(null);
  const affinities = useMemo(() => {
    const spells = deckSpellAffinities(deck, index);
    return deck.affinity ? [deck.affinity, ...spells.filter((a) => a !== deck.affinity)] : spells;
  }, [deck, index]);
  const shown = hovered ?? lordTmpl;

  return (
    <Dialog id="pl-dialog" className="pl-deckview" labelledBy="pl-dialogName" onClose={onClose}>
      <div id="pl-content">
        <div className="pl-lists">
          <div className="pl-preview">
            <p className="pl-eyebrow">Decklist</p>
            <h2 id="pl-dialogName">{title}</h2>
            <div className="pl-affs">
              {affinities.map((a) => (
                <span key={a} className="pl-aff" style={{ '--pl-tone': tintOf(a) } as React.CSSProperties}>
                  <span className="pl-mark">
                    <Sigil affinity={a} />
                  </span>
                  {a}
                </span>
              ))}
            </div>
            <div className="pl-list-card">{shown && <CardFit key={cardKey(shown)} tmpl={shown} />}</div>
            <button type="button" className="pl-outline" onClick={onEdit}>
              <Icon name="stack" />
              {editLabel}
            </button>
          </div>
          <div className="pl-list-area">
            <div className="pl-segments" role="group" aria-label="Deck section">
              {PARTS.map((p) => (
                <button key={p.part} type="button" aria-pressed={part === p.part} onClick={() => setPart(p.part)}>
                  {p.label} · {totals[p.part]}
                </button>
              ))}
            </div>
            <div id="pl-rows" key={part} tabIndex={0} aria-label="Cards in deck" onMouseLeave={() => setHovered(null)}>
              {totals[part] === 0 && <p>No cards in this {part === 'main' ? 'deck' : 'sideboard'}.</p>}
              {DECK_SECTIONS.filter((cat) => sections[part][cat].length > 0).map((cat) => (
                <section className="pl-category" key={cat}>
                  <h3>
                    {CATEGORY_LABELS[cat]} <span>{countListed(sections[part][cat])}</span>
                  </h3>
                  {sections[part][cat].map(({ tmpl, count }) => (
                    <div className="pl-row" key={cardKey(tmpl)} onMouseEnter={() => setHovered(tmpl)}>
                      <b>{count}</b>
                      <span>
                        {tmpl.name}
                        {artLabel(tmpl) && ` · ${artLabel(tmpl)}`}
                      </span>
                      <span className="pl-mark" style={{ '--pl-tone': tintOf(tmpl.affinity) } as React.CSSProperties} role="img" aria-label={tmpl.affinity} title={tmpl.affinity}>
                        <Sigil affinity={tmpl.affinity} />
                      </span>
                      <span className="pl-cost">{tmpl.cost ?? ''}</span>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
