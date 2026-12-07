import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardInstance } from '../engine/types';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { CardView, getCardDims } from './CardView';
import { useBoardLayout } from './boardScale';
import { lordCardEl, overCard, zoomRect } from './lordGeometry';
import { prefersReducedMotion } from './landFlight';
import { useNetCatchingUp } from './revealState';
import { ASCEND_COLORS, ascendKind } from './ascendPalette';

// Turning a Nexus Lord over (Ascend, or back): the card grows out of its
// slot to the same place and size as the hover zoom (LordZoom.tsx), turns
// over in 3D to its other face, holds there a moment, then settles back
// into its slot. Ascending also sets off a burst of light in the Lord's
// affinity colour behind it as it turns.
//
// Driven by the game state (card.isFlipped changing), not the click, so the
// other player sees it too online — but not while a client is catching up
// on the log after a refresh, nor when a restart puts the Lord back.
//
// If the pointer is still on the Lord when the copy would settle back, it
// stops there instead and hands over to the hover zoom (LordZoom), which is
// in the same place — rather than shrinking in only to grow straight back out.

const FLIP_MS = 1900;
/** Where the hold ends and the return leg starts. */
const RETURN_AT = 0.84;
/** The copy's own drop shadow, kept through the ascend flash (which animates filter). */
const SHADOW = 'drop-shadow(0 18px 36px rgba(0, 0, 0, 0.7))';

interface Run {
  n: number;
  from: boolean;
  to: boolean;
  geom: { from: DOMRect; left: number; top: number; w: number; h: number };
}

export function LordFlip({ card, onActive }: { card: CardInstance; onActive: (active: boolean) => void }) {
  const layout = useBoardLayout();
  const catchingUp = useNetCatchingUp();
  const prev = useRef<{ id: string; flipped: boolean } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const p = prev.current;
    prev.current = { id: card.id, flipped: card.isFlipped };
    if (!p || p.id !== card.id || p.flipped === card.isFlipped || catchingUp || prefersReducedMotion()) return;
    // A restart (same card ids, empty log) isn't a flip.
    if (useGameStore.getState().log.length === 0) return;
    const el = lordCardEl(card.id);
    const from = el?.getBoundingClientRect();
    if (!from || !from.width) return;
    setRun({ n: Date.now(), from: p.flipped, to: card.isFlipped, geom: { from, ...zoomRect(from, layout) } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, card.isFlipped]);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!run || !root) return;
    onActive(true);
    const legs = (back: string) => [
      { transform: overCard(run.geom.from, run.geom), offset: 0, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      { transform: 'none', offset: 0.15 },
      { transform: 'none', offset: RETURN_AT, easing: 'cubic-bezier(0.55, 0, 0.7, 0.4)' },
      { transform: back, offset: 1 },
    ];
    // Out of the slot, hold while it turns, back into the slot.
    const move = root.animate(legs(overCard(run.geom.from, run.geom)), { duration: FLIP_MS, fill: 'both' });
    // The turn: accelerating to edge-on (lifting a little), decelerating onto the other face.
    root.querySelector('.lord-flip-inner')?.animate(
      [
        { transform: 'perspective(1400px) rotateY(0deg) scale(1)', offset: 0 },
        { transform: 'perspective(1400px) rotateY(0deg) scale(1)', offset: 0.2, easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)' },
        { transform: 'perspective(1400px) rotateY(90deg) scale(1.08)', offset: 0.38, easing: 'cubic-bezier(0.1, 0.5, 0.4, 1)' },
        { transform: 'perspective(1400px) rotateY(180deg) scale(1)', offset: 0.58 },
        { transform: 'perspective(1400px) rotateY(180deg) scale(1)', offset: 1 },
      ],
      { duration: FLIP_MS, fill: 'both' },
    );
    if (run.to) {
      // Ascending: the new face comes round in a flash, light blooms behind it and a ring rolls out.
      root.animate(
        [
          { filter: `brightness(1) saturate(1) ${SHADOW}`, offset: 0 },
          { filter: `brightness(1) saturate(1) ${SHADOW}`, offset: 0.34 },
          { filter: `brightness(1.7) saturate(1.2) ${SHADOW}`, offset: 0.42 },
          { filter: `brightness(1) saturate(1) ${SHADOW}`, offset: 0.66 },
          { filter: `brightness(1) saturate(1) ${SHADOW}`, offset: 1 },
        ],
        { duration: FLIP_MS, fill: 'both' },
      );
      root.querySelector('.lord-flip-burst')?.animate(
        [
          { opacity: 0, transform: 'scale(0.6)', offset: 0 },
          { opacity: 0, transform: 'scale(0.6)', offset: 0.3 },
          { opacity: 1, transform: 'scale(1)', offset: 0.42 },
          { opacity: 0.55, transform: 'scale(1.08)', offset: 0.62 },
          { opacity: 0, transform: 'scale(1.15)', offset: 0.86 },
          { opacity: 0, transform: 'scale(1.15)', offset: 1 },
        ],
        { duration: FLIP_MS, fill: 'both', easing: 'ease-out' },
      );
      root.querySelector('.lord-flip-ring')?.animate(
        [
          { opacity: 0, transform: 'scale(0.92)', offset: 0 },
          { opacity: 0, transform: 'scale(0.92)', offset: 0.36 },
          { opacity: 0.95, transform: 'scale(1)', offset: 0.42 },
          { opacity: 0, transform: 'scale(1.3)', offset: 0.74 },
          { opacity: 0, transform: 'scale(1.3)', offset: 1 },
        ],
        { duration: FLIP_MS, fill: 'both', easing: 'ease-out' },
      );
    }
    // Timers rather than onfinish: animation events wait for a rendered frame.
    const end = () => {
      setRun(null);
      onActive(false);
    };
    let t = 0;
    const atReturn = window.setTimeout(() => {
      const ui = useUIStore.getState();
      if (ui.hoveredCardId === card.id && !ui.arrowDraft) {
        end();
        return;
      }
      // The slot may have moved since the start (the panel re-fits itself
      // round the "Ascended" tag): settle into where it is now.
      const now = lordCardEl(card.id)?.getBoundingClientRect();
      if (now?.width && move.effect instanceof KeyframeEffect) move.effect.setKeyframes(legs(overCard(now, run.geom)));
      t = window.setTimeout(end, FLIP_MS * (1 - RETURN_AT) + 30);
    }, FLIP_MS * RETURN_AT);
    return () => {
      window.clearTimeout(atReturn);
      window.clearTimeout(t);
      onActive(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  if (!run) return null;
  const kind = ascendKind(card.affinity);
  const color = kind ? ASCEND_COLORS[kind].glow : '#e8c977';
  const scale = run.geom.h / getCardDims('lg').h;
  return createPortal(
    <div
      ref={ref}
      key={run.n}
      className={`lord-flip${run.to ? ' is-ascending' : ''}${kind === 'prismatic' ? ' is-prismatic' : ''}`}
      style={{ left: run.geom.left, top: run.geom.top, width: run.geom.w, height: run.geom.h, '--ascend': color } as React.CSSProperties}
      aria-hidden="true"
    >
      {run.to && (
        <>
          <div className="lord-flip-burst" />
          <div className="lord-flip-ring" />
        </>
      )}
      <div className="lord-flip-inner">
        <div className="lord-flip-face">
          <CardView card={{ ...card, isFlipped: run.from }} size="lg" scale={scale} showCounters={false} forceUpright />
        </div>
        <div className="lord-flip-face lord-flip-face-back">
          <CardView card={{ ...card, isFlipped: run.to }} size="lg" scale={scale} showCounters={false} forceUpright />
        </div>
      </div>
    </div>,
    document.body,
  );
}
