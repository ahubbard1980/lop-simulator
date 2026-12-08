import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardInstance } from '../engine/types';
import { useUIStore } from '../engine/uiStore';
import { CardView, getCardDims } from './CardView';
import { useBoardLayout } from './boardScale';
import { lordCardEl, overCard, zoomRect } from './lordGeometry';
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

const OPEN_MS = 230;
const CLOSE_MS = 150;

export function LordZoom({ card, suppressed }: { card: CardInstance; suppressed?: boolean }) {
  const hovered = useUIStore((s) => s.hoveredCardId === card.id && !s.arrowDraft);
  const layout = useBoardLayout();
  // Pressing the card (a drag starting, or a click to flip it) puts the zoom
  // away until the press ends — so it never hangs over a drag. So does the
  // flip animation (LordFlip), which lifts the card itself.
  const [pressed, setPressed] = useState(false);
  // After a flip has slammed the card back into its slot, the zoom stays shut
  // until the pointer leaves the card — not popping straight back up over it.
  const [heldAfterFlip, setHeldAfterFlip] = useState(false);
  const open = hovered && !pressed && !suppressed && !heldAfterFlip;
  const [geom, setGeom] = useState<{ from: DOMRect; left: number; top: number; w: number; h: number } | null>(null);
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // The flip takes over at once — no shrinking zoom showing the old face
  // under the copy that's lifting out.
  useLayoutEffect(() => {
    if (!suppressed) return;
    setHeldAfterFlip(useUIStore.getState().hoveredCardId === card.id);
    setGeom(null);
    setClosing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppressed]);
  useEffect(() => {
    if (!hovered) setHeldAfterFlip(false);
  }, [hovered]);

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
      const el = lordCardEl(card.id);
      if (!el) return;
      const from = el.getBoundingClientRect();
      setClosing(false);
      setGeom({ from, ...zoomRect(from, layout) });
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
