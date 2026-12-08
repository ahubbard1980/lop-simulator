import { useMemo } from 'react';
import { validateDeck } from '../deck/validate';
import { getSplashAffinity, getUniversalCardIndex } from '../deck/cardPool';
import type { Deck } from '../deck/types';

// Shared by OnlineSetup.tsx and the Goldfish deck flow in App.tsx — same
// row styling/validity gating either way, just fed a different deck list
// (the starter decks, or the player's own local/cloud decks).
interface DeckPickerProps {
  decks: Deck[];
  selectedName: string | null;
  onSelect: (name: string) => void;
  loading?: boolean;
  emptyMessage: string;
}

export function DeckPicker({ decks, selectedName, onSelect, loading, emptyMessage }: DeckPickerProps) {
  const index = useMemo(() => getUniversalCardIndex(), []);
  if (loading) return <div className="online-deck-empty">Loading your decks…</div>;
  if (decks.length === 0) return <div className="online-deck-empty">{emptyMessage}</div>;

  return (
    <div className="online-deck-list">
      {decks.map((deck) => {
        const validation = validateDeck(deck);
        const splash = getSplashAffinity(deck, index);
        return (
          <button
            key={deck.name}
            type="button"
            className={`online-deck-option${deck.name === selectedName ? ' active' : ''}${!validation.valid ? ' invalid' : ''}`}
            disabled={!validation.valid}
            title={validation.valid ? undefined : validation.errors.join(' ')}
            onClick={() => onSelect(deck.name)}
            data-sfx="deckSelect"
          >
            <span>{deck.name}</span>
            <span className="online-deck-option-affinity">
              {deck.affinity ?? '—'}
              {splash ? ` / ${splash}` : ''}
            </span>
            {!validation.valid && <span className="online-deck-option-flag">Incomplete</span>}
          </button>
        );
      })}
    </div>
  );
}
