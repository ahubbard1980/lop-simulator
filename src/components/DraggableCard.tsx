import { memo, useCallback, useMemo } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import type { CardInstance, PlayerId } from '../engine/types';
import { CardView, type CardSize } from './CardView';
import { cardDragId, cardTargetId } from './dnd';
import { useUIStore } from '../engine/uiStore';
import { useGameStore } from '../engine/store';
import { isCreature } from '../engine/creatureTypes';
import { buildCardMenuItems } from './cardMenu';

interface DraggableCardProps {
  card: CardInstance;
  size?: CardSize;
  /** Multiplier on `size` (see CardView) — board zones size their cards from the board scale. */
  scale?: number;
  faceDown?: boolean;
  style?: React.CSSProperties;
  className?: string;
  onClick?: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Field cards are also drop targets, so Sigils dragged onto them can attach. */
  dropTarget?: boolean;
  disabled?: boolean;
  flipped180?: boolean;
  showCounters?: boolean;
  /** Viewer for the default right-click action menu. Omit to disable the built-in menu (e.g. pile cards with their own menu). */
  viewer?: PlayerId;
}

export const DraggableCard = memo(function DraggableCard({ card, size, scale, faceDown, style, className, onClick, onContextMenu, dropTarget, disabled, flipped180, showCounters, viewer }: DraggableCardProps) {
  // Memoized so useDraggable/useDroppable get a referentially stable `data`
  // object across renders that don't actually change it — a fresh object
  // literal every render is what dnd-kit docs warn against, and with dozens
  // of these mounting at once (a fresh hand/field render) it was the
  // likely source of a "Cannot update a component while rendering a
  // different component" warning naming DraggableCard/Board.
  const dragData = useMemo(
    () => ({ cardId: card.id, fromZone: card.zone, fromOwner: card.owner, size, scale, flipped180 }),
    [card.id, card.zone, card.owner, size, scale, flipped180],
  );
  const dropData = useMemo(() => ({ cardId: card.id }), [card.id]);
  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({
    id: cardDragId(card.id),
    data: dragData,
    disabled,
  });
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: cardTargetId(card.id),
    data: dropData,
    disabled: !dropTarget,
  });
  const openContextMenu = useUIStore((s) => s.openContextMenu);
  const isSelected = useUIStore((s) => s.selectedCardIds.has(card.id));
  // An ability is being aimed, and this card is part of it (AbilityPrompt.tsx).
  const mark = useUIStore((s) => s.marks?.[card.id]);
  const dispatch = useGameStore((s) => s.dispatch);
  // Its part in the combat under way.
  const fights = useGameStore((s) => {
    const combat = s.state?.combat;
    if (!combat) return '';
    if (combat.attacks.some((a) => a.cardId === card.id)) return ' is-attacking';
    if (combat.attacks.some((a) => a.blockers.includes(card.id))) return ' is-blocking';
    // The attacker's creatures that stayed home step back, so the attack stands out.
    return card.zone === 'field' && card.owner === combat.player && isCreature(card) ? ' is-sitting-out' : '';
  });
  const fightTag = mark?.tone && mark.role === 'picked' ? mark.tone : fights === ' is-attacking' ? 'attack' : fights === ' is-blocking' ? 'block' : undefined;

  // What CardView is given stays the same object from one render to the next,
  // so it can tell nothing has changed.
  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      setDragRef(node);
      if (dropTarget) setDropRef(node);
    },
    [setDragRef, setDropRef, dropTarget],
  );

  // The actual dragged visual is a portaled clone in <DragOverlay/> (see
  // Board.tsx) — it renders outside every zone's `overflow: hidden` clip and
  // outside any local stacking context, so it never gets visually clipped or
  // painted behind a sibling zone while crossing over it. The original node
  // just dims in place instead of chasing the pointer with a live transform,
  // which also removes the jitter that came from parent hover transitions
  // (e.g. the hand card's hover pop-out) fighting the per-frame drag offset.
  const cardStyle = useMemo<React.CSSProperties | undefined>(() => (isDragging ? { ...style, opacity: 0.3 } : style), [isDragging, style]);

  const openMenu = useCallback(
    (e: React.MouseEvent) => {
      if (!viewer) return;
      e.preventDefault();
      openContextMenu(e.clientX, e.clientY, buildCardMenuItems(card, viewer, dispatch));
    },
    [card, viewer, dispatch, openContextMenu],
  );
  const handleContextMenu = onContextMenu ?? (viewer ? openMenu : undefined);

  return (
    <CardView
      ref={setRefs}
      card={card}
      size={size}
      scale={scale}
      faceDown={faceDown}
      flipped180={flipped180}
      showCounters={showCounters}
      onClick={onClick}
      onContextMenu={handleContextMenu}
      className={`${className ?? ''}${card.exhausted && card.zone === 'field' ? ' is-sideways' : ''}${isDragging ? ' is-dragging' : ''}${isOver ? ' is-drop-target' : ''}${isSelected ? ' card-selected' : ''}${mark ? ` is-mark-${mark.role}${mark.tone ? ` is-tone-${mark.tone}` : ''}` : fights}`}
      mark={mark}
      fight={fightTag}
      style={cardStyle}
      {...attributes}
      {...listeners}
    />
  );
});
