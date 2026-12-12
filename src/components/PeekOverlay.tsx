import { useMemo, useState } from 'react';
import { useDndContext } from '@dnd-kit/core';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { DraggableCard } from './DraggableCard';
import { placedSince } from './deckView';

// A private look at the top X cards of a deck. Face-up regardless of the
// card's real faceDown state since only the requesting viewer sees this.
export function PeekOverlay() {
  const peek = useUIStore((s) => s.peek);
  const closePeek = useUIStore((s) => s.closePeek);
  // Fades away while a card is dragged out, like ZoneOverlay.
  const dragging = !!useDndContext().active;
  // Select the stable `cards` map reference itself, then derive the peeked
  // list with useMemo — returning a freshly-mapped array straight from the
  // selector defeats useSyncExternalStore's reference-equality check and
  // causes an infinite render loop.
  const allCards = useGameStore((s) => s.state?.cards);
  // A peeked card you've dealt with leaves the window: moved to any other
  // zone, or put back on the deck (top, bottom or shuffled in) since the
  // peek opened.
  const [opened, setOpened] = useState<{ peek: typeof peek; at: number } | null>(null);
  if (peek && opened?.peek !== peek) setOpened({ peek, at: Date.now() });
  const cards = useMemo(() => {
    if (!peek || !allCards || opened?.peek !== peek) return [];
    const putBack = placedSince(opened.at, peek.player, true);
    return peek.cardIds
      .map((id) => allCards[id])
      .filter((c): c is NonNullable<typeof c> => !!c && c.zone === 'deck' && c.owner === peek.player && !putBack.has(c.id));
  }, [peek, allCards, opened]);

  if (!peek) return null;

  return (
    <div className={`zone-overlay-backdrop${dragging ? ' is-dragging-out' : ''}`} onClick={closePeek}>
      <div className="zone-overlay peek-overlay" onClick={(e) => e.stopPropagation()}>
        <div className="zone-overlay-header">
          <span>Private peek — top {peek.cardIds.length} card{peek.cardIds.length === 1 ? '' : 's'} (only you can see this)</span>
          <button onClick={closePeek}>Close</button>
        </div>
        <div className="zone-overlay-grid">
          {cards.length === 0 && <div className="zone-overlay-empty">Nothing left to look at.</div>}
          {cards.map((card) => (
            <DraggableCard key={card.id} card={card} size="md" faceDown={false} viewer={peek.player} />
          ))}
        </div>
      </div>
    </div>
  );
}
