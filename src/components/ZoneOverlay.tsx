import { useRef } from 'react';
import { useDndContext } from '@dnd-kit/core';
import type { CardInstance, PlayerId } from '../engine/types';
import { useUIStore } from '../engine/uiStore';
import { useGameStore } from '../engine/store';
import { DraggableCard } from './DraggableCard';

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
  const sorted = cards.slice().sort((a, b) => a.zoneIndex - b.zoneIndex);
  const hidden = (card: CardInstance) => zone === 'deck' && player !== viewer && !card.revealedTo.includes(viewer);
  const title = zone === 'deck' ? `${player === viewer ? 'Your deck' : `${player} — deck`} (${cards.length}) · top card first` : `${player} — ${label} (${cards.length})`;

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

/** Cards this player put on top or bottom of a deck since `since`, by id — the last placement of each wins. */
function placedSince(since: number, viewer: PlayerId): Map<string, 'top' | 'bottom'> {
  const s = useGameStore.getState();
  const actions = s.netMode ? [...s.confirmedLog.map((row) => row.action), ...s.pendingActions] : s.log.slice(0, s.pointer);
  const placed = new Map<string, 'top' | 'bottom'>();
  for (const a of actions) {
    if (a.type !== 'MOVE_TO_DECK' || a.player !== viewer || a.timestamp < since) continue;
    if (a.position === 'shuffle') placed.delete(a.cardId);
    else placed.set(a.cardId, a.position);
  }
  return placed;
}
