import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

// Turning a Nexus Lord over off the board (the setup screen's hero and its
// Lord picker), to see its Ascended side.
//
// The card turns edge-on, swaps faces while it's edge-on, and turns the rest
// of the way — rather than the two-faced preserve-3d card of
// NexusLordFlipCard — so the Lord's living border (LordAura), which wraps the
// one face on show, turns with the card instead of being drawn twice.

const PERSPECTIVE = 'perspective(1400px)';
const TURN_IN = 260;
const TURN_OUT = 360;

export function useLordFlip(backUrl: string | undefined) {
  const ref = useRef<HTMLDivElement>(null);
  const [back, setBack] = useState(false);
  const busy = useRef(false);

  // Decode the back now, so it's ready the moment the card is edge-on.
  useEffect(() => {
    if (!backUrl) return;
    const img = new Image();
    img.src = backUrl;
    img.decode?.().catch(() => {});
  }, [backUrl]);

  const flip = useCallback(() => {
    if (!backUrl) return;
    const el = ref.current;
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!el || typeof el.animate !== 'function' || still) {
      setBack((b) => !b);
      return;
    }
    if (busy.current) return;
    busy.current = true;
    // Over to the left going to the back, back to the right coming home.
    const dir = back ? -1 : 1;
    const turnIn = el.animate(
      [
        { transform: `${PERSPECTIVE} rotateY(0deg) scale(1)` },
        { transform: `${PERSPECTIVE} rotateY(${90 * dir}deg) scale(1.06)` },
      ],
      { duration: TURN_IN, easing: 'cubic-bezier(0.55, 0, 0.9, 0.55)', fill: 'forwards' },
    );
    turnIn.onfinish = () => {
      flushSync(() => setBack((b) => !b));
      const turnOut = el.animate(
        [
          { transform: `${PERSPECTIVE} rotateY(${-90 * dir}deg) scale(1.06)` },
          { transform: `${PERSPECTIVE} rotateY(0deg) scale(1)` },
        ],
        { duration: TURN_OUT, easing: 'cubic-bezier(0.15, 0.6, 0.3, 1)' },
      );
      turnIn.cancel();
      const done = () => {
        busy.current = false;
      };
      turnOut.onfinish = done;
      turnOut.oncancel = done;
    };
  }, [back, backUrl]);

  return { ref, back, flip, canFlip: !!backUrl };
}
