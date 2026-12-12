import { useMemo, useRef } from 'react';
import { useDndContext } from '@dnd-kit/core';
import type { CardInstance, PlayerId } from '../engine/types';
import { useUIStore } from '../engine/uiStore';
import { useGameStore } from '../engine/store';
import { DraggableCard } from './DraggableCard';
import { placedSince } from './deckView';

interface ZoneOverlayProps {
  cards: CardInstance[];
  player: PlayerId;
  zone: 'deck' | 'dustrealm' | 'banished';
  label: string;
  viewer: PlayerId;
}

// A pile laid out in a window, in order (a deck's top card first). Every card
// can be dragged out onto the board, or right-clicked to send it anywhere
// (play, hand, Dustrealm, Banished, top/bottom of the deck, shuffled in).
//
// Your own deck shows face up — that's what searching it is for. Someone
// else's stays face down (online, that's your opponent's hidden library),
// except any card that's been revealed to you.
//
// While a card is being dragged the window fades away, so you can see the
// board you're dropping it on; it comes back when the card lands.
//
// Closing it after looking through your own deck shuffles the deck, as
// searching a deck does — so what you saw of its order is gone. A card you
// put on top or bottom of it while the window was open ("search for a card
// and put it on top") stays where you put it; the rest is shuffled.
//
// A card you do something with leaves the window: moved to another zone it's
// simply no longer in this pile, and one put back on the deck (top, bottom or
// shuffled in) is dealt with too, so it drops out of the deck's window.
export function ZoneOverlay({ cards, player, zone, label, viewer }: ZoneOverlayProps) {
  const closeZone = useUIStore((s) => s.closeZone);
  const dispatch = useGameStore((s) => s.dispatch);
  const openedAt = useRef(Date.now());
  const close = () => {
    closeZone();
    if (zone !== 'deck' || player !== viewer) return;
    const placed = placedSince(openedAt.current, viewer);
    // The deck as it is now, not as last rendered.
    const order = Object.values(useGameStore.getState().state?.cards ?? {})
      .filter((c) => c.owner === player && c.zone === 'deck')
      .sort((a, b) => a.zoneIndex - b.zoneIndex)
      .map((c) => c.id);
    const keepTop = order.filter((id) => placed.get(id) === 'top');
    const keepBottom = order.filter((id) => placed.get(id) === 'bottom');
    dispatch({
      type: 'SHUFFLE_DECK',
      player: viewer,
      targetPlayer: player,
      ...(keepTop.length && { keepTop }),
      ...(keepBottom.length && { keepBottom }),
    });
  };
  const dragging = !!useDndContext().active;
  // Re-read whenever the game changes (the cards passed in are rebuilt then).
  const putBack = useMemo(
    () => (zone === 'deck' ? new Set(placedSince(openedAt.current, viewer, true).keys()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards, zone, viewer],
  );
  const sorted = cards.filter((c) => !putBack?.has(c.id)).sort((a, b) => a.zoneIndex - b.zoneIndex);
  const hidden = (card: CardInstance) => zone === 'deck' && player !== viewer && !card.revealedTo.includes(viewer);
  const title = zone === 'deck' ? `${player === viewer ? 'Your deck' : `${player} — deck`} (${sorted.length}) · top card first` : `${player} — ${label} (${sorted.length})`;

  return (
    <div className={`zone-overlay-backdrop${dragging ? ' is-dragging-out' : ''}`} onClick={close}>
      <div className="zone-overlay" onClick={(e) => e.stopPropagation()}>
        <div className="zone-overlay-header">
          <span>{title}</span>
          <button onClick={close}>{zone === 'deck' && player === viewer ? 'Close & shuffle' : 'Close'}</button>
        </div>
        <div className="zone-overlay-grid">
          {sorted.length === 0 && <div className="zone-overlay-empty">No cards here.</div>}
          {sorted.map((card) => (
            <DraggableCard key={card.id} card={card} size="md" faceDown={hidden(card)} viewer={viewer} />
          ))}
        </div>
      </div>
    </div>
  );
}

