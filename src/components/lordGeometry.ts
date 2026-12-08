import { getCardDims } from './CardView';
import { handHoverHeight, type BoardLayout } from './boardScale';

// Where a Nexus Lord's enlarged copy goes — shared by the hover zoom
// (LordZoom.tsx) and the ascend flip (LordFlip.tsx), which grow out of the
// same card to the same place.

const MARGIN = 8;

/** The transform that puts the zoom (at `to`) exactly over the card (at `from`). */
export function overCard(from: DOMRect, to: { left: number; top: number; w: number; h: number }): string {
  const dx = from.left + from.width / 2 - (to.left + to.w / 2);
  const dy = from.top + from.height / 2 - (to.top + to.h / 2);
  // An exhausted Lord's box is turned sideways: its long side is still the card's height.
  const k = Math.max(from.width, from.height) / to.h;
  return `translate(${dx}px, ${dy}px) scale(${k})`;
}

/** The Lord's card element on the board (not the drag ghost). */
export function lordCardEl(cardId: string): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>(`[data-card-id="${CSS.escape(cardId)}"]`)).find(
      (e) => e.closest('.nexus-lord-panel') && !e.closest('.drag-overlay-wrap'),
    ) ?? null
  );
}

/**
 * Where the zoomed Lord goes: as tall as a popped-out hand card (or `minH`,
 * if taller), centred on the card, kept on screen.
 */
export function zoomRect(from: DOMRect, layout: BoardLayout, minH = 0): { left: number; top: number; w: number; h: number } {
  const h = Math.min(Math.max(handHoverHeight(layout), minH), window.innerHeight - MARGIN * 2);
  const { w: baseW, h: baseH } = getCardDims('lg');
  const w = (baseW / baseH) * h;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const left = clamp(from.left + from.width / 2 - w / 2, MARGIN, window.innerWidth - w - MARGIN);
  const top = clamp(from.top + from.height / 2 - h / 2, MARGIN, window.innerHeight - h - MARGIN);
  return { left, top, w, h };
}

