import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useEffects } from '../effects';
import { prefersReducedMotion } from './landFlight';

// A card picked up out of the hand, on the cursor.
//
// dnd-kit keeps the card's box exactly on the cursor. Inside that box the card
// moves a little on its own: it comes down from the size and place it was
// lifted from (the hovered card is twice as big) instead of blinking to a
// small one, and it leans into the way it's being moved. Both are transforms
// on layers of their own, so React and layout have no part in them.

interface Held {
  cardId: string;
  owner: string;
  startY: number;
  /** Lifted clear of the hand: from here on, where it's let go is where it goes (dnd.ts). */
  lifted: boolean;
  /** Where the cursor is, and how far the card is leaning (deg): where a landing starts from. */
  x: number;
  y: number;
  lean: number;
  /** The card as it looked when it was picked up: its middle, and its width. */
  from: { x: number; y: number; width: number } | null;
}

/** The card held right now, if it came out of a hand. */
export const held: { now: Held | null } = { now: null };

/** How much bigger than its place in the hand a held card is. */
export const HELD_SCALE = 1.08;
const PICK_UP_MS = 190;

/** Most it leans (deg), and how much per px/ms of sideways speed. */
const MAX_LEAN = 9;
const LEAN_PER_SPEED = 5.5;

export function pickUp(cardId: string, owner: string, at: { x: number; y: number }) {
  const el = document.querySelector<HTMLElement>(`[data-hand-slot="${CSS.escape(cardId)}"] .hand-card-draw`);
  const r = el?.getBoundingClientRect();
  held.now = {
    cardId,
    owner,
    startY: at.y,
    lifted: false,
    x: at.x,
    y: at.y,
    lean: 0,
    from: r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width } : null,
  };
}

export function HeldCard({ children }: { children: ReactNode }) {
  const size = useRef<HTMLDivElement>(null);
  const leaning = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const me = held.now;
    const el = size.current;
    if (!me || !el) return;
    const still = prefersReducedMotion();
    if (me.from && el.offsetWidth && !still) {
      el.animate(
        [
          { transform: `translate(${me.from.x - me.x}px, ${me.from.y - me.y}px) scale(${me.from.width / el.offsetWidth})` },
          { transform: `translate(0px, 0px) scale(${HELD_SCALE})` },
        ],
        { duration: PICK_UP_MS, easing: 'cubic-bezier(0.2, 0.8, 0.25, 1)' },
      );
    }

    const leans = !still && useEffects.getState().level !== 'low';
    let frame = 0;
    let last = 0;
    let lastX = me.x;
    let speed = 0;
    const step = (now: number) => {
      const dt = Math.min(Math.max(now - last, 1), 50);
      last = now;
      // Smoothed over time, not frames: the same on a 60 Hz screen as a 165 Hz one.
      speed += ((me.x - lastX) / dt - speed) * (1 - Math.exp(-dt / 45));
      lastX = me.x;
      const target = Math.max(-MAX_LEAN, Math.min(MAX_LEAN, speed * LEAN_PER_SPEED));
      me.lean += (target - me.lean) * (1 - Math.exp(-dt / 70));
      const settled = Math.abs(me.lean) < 0.05 && Math.abs(speed) < 0.005;
      if (settled) me.lean = 0;
      if (leaning.current) leaning.current.style.transform = `rotate(${me.lean.toFixed(2)}deg)`;
      frame = settled ? 0 : requestAnimationFrame(step);
    };
    const onMove = (e: PointerEvent) => {
      me.x = e.clientX;
      me.y = e.clientY;
      if (!leans || frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={size} className="held-card" style={{ transform: `scale(${HELD_SCALE})` }}>
      <div ref={leaning}>{children}</div>
    </div>
  );
}
