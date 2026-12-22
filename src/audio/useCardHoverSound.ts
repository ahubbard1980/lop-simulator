import { useEffect } from 'react';
import { SFX, playSfx, preloadSfx } from './sfx';

/** At most one card flick this often, so sweeping across a row of cards doesn't rattle (same as the board's). */
const CARD_HOVER_GAP_MS = 80;

/**
 * The board's card hover sound (Board.tsx) for a screen outside the game:
 * a soft card flick as the mouse moves onto a card, where a "card" is the
 * nearest element matching `cardSelector`. Mouse only, not while a button
 * is held, once per card (moving within it stays quiet).
 */
export function useCardHoverSound(cardSelector: string) {
  useEffect(() => {
    preloadSfx(SFX.cardHover);
    let last: Element | null = null;
    let lastSound = 0;
    const onMove = (e: PointerEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const card = el instanceof Element ? el.closest(cardSelector) : null;
      if (card === last) return;
      last = card;
      const now = performance.now();
      if (card && e.pointerType === 'mouse' && e.buttons === 0 && now - lastSound >= CARD_HOVER_GAP_MS) {
        lastSound = now;
        playSfx(SFX.cardHover, e.clientX);
      }
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [cardSelector]);
}
