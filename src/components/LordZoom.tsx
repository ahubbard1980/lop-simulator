import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardInstance } from '../engine/types';
import { useUIStore } from '../engine/uiStore';
import { CardView, getCardDims } from './CardView';
import { handHoverHeight, useBoardLayout } from './boardScale';
import { prefersReducedMotion } from './landFlight';

// Hovering a Nexus Lord pops it out in place, the way a hovered hand card
// does — straightened, enlarged to the same height as a popped-out hand card
// (handHoverHeight), growing out of the card itself and kept on screen —
// instead of the delayed floating preview other board cards use.
//
// A fixed-position copy on <body>: the Lord sits in a narrow, fit-scaled
// column that would clip (and shrink) anything grown in place. The copy
// ignores the pointer, so hovering is still decided by what's under it — the
// real card — and the zoom closes as soon as the pointer leaves the card.

const MARGIN = 8;
const OPEN_MS = 230;
const CLOSE_MS = 150;

/** The transform that puts the zoom (at `to`) exactly over the card (at `from`). */
function overCard(from: DOMRect, to: { left: number; top: number; w: number; h: number }): string {
  const dx = from.left + from.width / 2 - (to.left + to.w / 2);
  const dy = from.top + from.height / 2 - (to.top + to.h / 2);
  // An exhausted Lord's box is turned sideways: its long side is still the card's height.
  const k = Math.max(from.width, from.height) / to.h;
  return `translate(${dx}px, ${dy}px) scale(${k})`;
}

export function LordZoom({ card }: { card: CardInstance }) {
  const hovered = useUIStore((s) => s.hoveredCardId === card.id && !s.arrowDraft);
  const layout = useBoardLayout();
  // Pressing the card (a drag starting, or a click to flip it) puts the zoom
  // away until the press ends — so it never hangs over a drag.
  const [pressed, setPressed] = useState(false);
  const open = hovered && !pressed;
  const [geom, setGeom] = useState<{ from: DOMRect; left: number; top: number; w: number; h: number } | null>(null);
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hovered) return;
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(`[data-card-id="${CSS.escape(card.id)}"]`)) setPressed(true);
    };
    const up = () => setPressed(false);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
    };
  }, [hovered, card.id]);

  // Opening: measure the card, place the zoom centred on it and nudged back
  // on screen. Closing: shrink back onto the card, then unmount.
  useLayoutEffect(() => {
    if (open) {
      const el = Array.from(document.querySelectorAll<HTMLElement>(`[data-card-id="${CSS.escape(card.id)}"]`)).find(
        (e) => e.closest('.nexus-lord-panel') && !e.closest('.drag-overlay-wrap'),
      );
      if (!el) return;
      const from = el.getBoundingClientRect();
      const h = Math.min(handHoverHeight(layout), window.innerHeight - MARGIN * 2);
      const { w: baseW, h: baseH } = getCardDims('lg');
      const w = (baseW / baseH) * h;
      const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
      const left = clamp(from.left + from.width / 2 - w / 2, MARGIN, window.innerWidth - w - MARGIN);
      const top = clamp(from.top + from.height / 2 - h / 2, MARGIN, window.innerHeight - h - MARGIN);
      setClosing(false);
      setGeom({ from, left, top, w, h });
      return;
    }
    if (!geom || closing) return;
    setClosing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The grow-out and shrink-back, from/to the card's own place.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !geom) return;
    if (prefersReducedMotion()) {
      if (closing) {
        setGeom(null);
        setClosing(false);
      }
      return;
    }
    const over = overCard(geom.from, geom);
    if (!closing) {
      el.animate(
        [
          { transform: over, opacity: 0.6, offset: 0 },
          { transform: 'none', opacity: 1, offset: 1 },
        ],
        { duration: OPEN_MS, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      );
      return;
    }
    el.animate(
      [
        { transform: 'none', opacity: 1 },
        { transform: over, opacity: 0 },
      ],
      { duration: CLOSE_MS, easing: 'ease-in', fill: 'forwards' },
    );
    // A timer rather than onfinish: animation events wait for a rendered frame.
    const t = window.setTimeout(() => {
      setGeom(null);
      setClosing(false);
    }, CLOSE_MS);
    return () => window.clearTimeout(t);
  }, [geom, closing]);

  if (!geom) return null;
  const scale = geom.h / getCardDims('lg').h;
  return createPortal(
    <div
      ref={ref}
      className="lord-zoom"
      style={{ left: geom.left, top: geom.top, width: geom.w, height: geom.h }}
      aria-hidden="true"
    >
      <CardView card={card} size="lg" scale={scale} showCounters={false} forceUpright />
    </div>,
    document.body,
  );
}
