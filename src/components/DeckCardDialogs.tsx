import type { CSSProperties } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import { cardKey } from '../deck/cardPool';
import type { DeckEntry, DeckPart } from '../deck/types';
import { CardFit } from '../play/CardFit';
import { tintOf } from '../play/lords';
import { rulesParagraphs } from '../play/rulesText';
import { Icon, Sigil } from '../play/Symbols';
import { DeckLayer } from './DeckLayer';

// The Deck Builder's two card windows: a card up close with its counts, and
// the choice between the arts of a card printed in several.

const PART_LABELS: Record<DeckPart, string> = { main: 'Main deck', side: 'Sideboard' };

interface StepperProps {
  label: string;
  count: number;
  canAdd: boolean;
  onAdd: () => void;
  onRemove: () => void;
}

function Stepper({ label, count, canAdd, onAdd, onRemove }: StepperProps) {
  return (
    <div className="ed-step">
      <span>{label}</span>
      <button type="button" data-sfx="none" aria-label={`Remove one: ${label}`} disabled={count === 0} onClick={onRemove}>
        −
      </button>
      <output>{count}</output>
      <button type="button" data-sfx="none" aria-label={`Add one: ${label}`} disabled={!canAdd} onClick={onAdd}>
        +
      </button>
    </div>
  );
}

interface CardDetailProps {
  tmpl: CardTemplate;
  counts: Record<DeckPart, number>;
  canAdd: Record<DeckPart, boolean>;
  onAdd: (tmpl: CardTemplate, part: DeckPart) => void;
  onRemove: (key: string, part: DeckPart) => void;
  onClose: () => void;
}

export function CardDetail({ tmpl, counts, canAdd, onAdd, onRemove, onClose }: CardDetailProps) {
  const facts = [
    tmpl.type,
    tmpl.rarity,
    tmpl.cost !== undefined && `${tmpl.cost} Resonance`,
    tmpl.power !== undefined && tmpl.toughness !== undefined && `${tmpl.power}/${tmpl.toughness}`,
  ].filter(Boolean);
  return (
    <DeckLayer kind="detail" title={tmpl.name} onClose={onClose}>
      <div className="ed-detailbody">
        <div className="ed-large">
          <CardFit tmpl={tmpl} />
        </div>
        <div>
          <h4>
            <span className="pl-mark" style={{ '--pl-tone': tintOf(tmpl.affinity) } as CSSProperties}>
              <Sigil affinity={tmpl.affinity} />
            </span>
            {tmpl.affinity}
          </h4>
          <p>{facts.join(' · ')}</p>
          <div className="ed-words">
            {rulesParagraphs(tmpl.rulesText).map((text, i) => (
              <p key={i}>{text}</p>
            ))}
          </div>
          {(['main', 'side'] as const).map((part) => (
            <Stepper
              key={part}
              label={PART_LABELS[part]}
              count={counts[part]}
              canAdd={canAdd[part]}
              onAdd={() => onAdd(tmpl, part)}
              onRemove={() => onRemove(cardKey(tmpl), part)}
            />
          ))}
        </div>
      </div>
    </DeckLayer>
  );
}

interface ArtPickerProps {
  /** Every art of one card, first printing first. */
  arts: CardTemplate[];
  part: DeckPart;
  /** The list being added to. */
  counts: DeckEntry[];
  canAdd: (art: CardTemplate) => boolean;
  onAdd: (tmpl: CardTemplate, part: DeckPart) => void;
  onRemove: (key: string, part: DeckPart) => void;
  onClose: () => void;
}

export function ArtPicker({ arts, part, counts, canAdd, onAdd, onRemove, onClose }: ArtPickerProps) {
  if (arts.length === 0) return null;
  return (
    <DeckLayer kind="variants" title={arts[0].name} onClose={onClose}>
      <p>Choose the art for your {PART_LABELS[part].toLowerCase()}.</p>
      <div className="ed-pair">
        {arts.map((art, i) => {
          const key = cardKey(art);
          const open = canAdd(art);
          return (
            <div key={key} className="ed-art-option">
              <button type="button" data-sfx="none" aria-label={`Add one Art ${i + 1}`} disabled={!open} onClick={() => onAdd(art, part)}>
                <CardFit tmpl={art} />
              </button>
              <Stepper
                label={`Art ${i + 1}`}
                count={counts.find((e) => e.key === key)?.count ?? 0}
                canAdd={open}
                onAdd={() => onAdd(art, part)}
                onRemove={() => onRemove(key, part)}
              />
            </div>
          );
        })}
      </div>
      <button type="button" className="pl-outline" onClick={onClose}>
        <Icon name="check" />
        Done
      </button>
    </DeckLayer>
  );
}
