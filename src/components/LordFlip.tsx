import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardInstance } from '../engine/types';
import { useGameStore } from '../engine/store';
import { CardView, getCardDims } from './CardView';
import { useBoardLayout } from './boardScale';
import { lordCardEl, overCard, zoomRect } from './lordGeometry';
import { prefersReducedMotion } from './landFlight';
import { useNetCatchingUp } from './revealState';
import { ASCEND_COLORS, ascendKind } from './ascendPalette';
import { SFX, playSfx, preloadSfx } from '../audio/sfx';
import { ASCEND_VOICES, ascendAmbienceFor, lordVoice, speak } from '../audio/voices';

// Turning a Nexus Lord over (Ascend, or back). The card lifts up out of its
// slot (the slot is left empty underneath), turns over in 3D to its other
// face, rises a touch as if wound up, then is slammed back down into its
// slot: it squashes on impact and bounces as it settles, a shockwave and
// sparks burst off its edges, the board jolts, and its aura re-ignites.
// Ascending also sets off a burst of light in the Lord's affinity colour as
// the new face comes round.
//
// Driven by the game state (card.isFlipped changing), not the click, so the
// other player sees it too online — but not while a client is catching up
// on the log after a refresh, nor when a restart puts the Lord back.

/** The timeline, in ms from the start. */
const T = {
  lifted: 280, // up out of the slot
  turnFrom: 200,
  edgeOn: 520,
  turnTo: 820, // the new face is round
  windFrom: 950, // a short rise before...
  windTo: 1090,
  impact: 1250, // ...the slam
  settled: 1550, // done bouncing
  fxEnd: 2000, // sparks and shockwave finished
};
const at = (ms: number) => ms / T.settled;

/** The lifted copy is at least this much bigger than the card on the board. */
const LIFT = 1.6;
const SPARKS = 18;

export type LordFlipPhase = 'lifted' | 'landing' | null;

interface Run {
  n: number;
  from: boolean;
  to: boolean;
  exhausted: boolean;
  geom: { from: DOMRect; left: number; top: number; w: number; h: number };
}

interface Spark {
  x: number;
  y: number;
  dx: number;
  dy: number;
  size: number;
  dur: number;
  grit: boolean;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Sparks round the edge of a w×h box, each thrown straight out from its centre. */
function makeSparks(w: number, h: number, s: number): Spark[] {
  const per = 2 * (w + h);
  return Array.from({ length: SPARKS }, (_, i) => {
    let d = ((i + rand(0, 0.8)) / SPARKS) * per;
    let x: number;
    let y: number;
    if (d < w) [x, y] = [d, 0];
    else if ((d -= w) < h) [x, y] = [w, d];
    else if ((d -= h) < w) [x, y] = [w - d, h];
    else [x, y] = [0, h - (d - w)];
    const ang = Math.atan2(y - h / 2, x - w / 2);
    const dist = rand(16, 44) * s;
    return {
      x,
      y,
      dx: Math.cos(ang) * dist,
      dy: Math.sin(ang) * dist,
      size: rand(2.2, 4.6) * s,
      dur: rand(480, 780),
      grit: Math.random() < 0.35,
    };
  });
}

export function LordFlip({ card, onPhase }: { card: CardInstance; onPhase: (phase: LordFlipPhase) => void }) {
  const layout = useBoardLayout();
  const catchingUp = useNetCatchingUp();
  const prev = useRef<{ id: string; flipped: boolean } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  /** Where it lands — measured again just before the slam (the slot can move). */
  const [land, setLand] = useState<DOMRect | null>(null);
  const [copyGone, setCopyGone] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const fxRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    preloadSfx(SFX.lordAscend);
    preloadSfx(SFX.lordSlam);
  }, []);
  const ascendVoice = lordVoice(ASCEND_VOICES, card.name);
  const ascendAmbience = ascendAmbienceFor(card.affinity);
  useLayoutEffect(() => {
    if (ascendVoice) preloadSfx(ascendVoice);
    if (ascendAmbience) preloadSfx(ascendAmbience);
  }, [ascendVoice, ascendAmbience]);

  useLayoutEffect(() => {
    const p = prev.current;
    prev.current = { id: card.id, flipped: card.isFlipped };
    if (!p || p.id !== card.id || p.flipped === card.isFlipped || catchingUp) return;
    // A restart (same card ids, empty log) isn't a flip. Online the log is
    // the server's (confirmedLog) and my unsent actions, not `log`, which
    // stays empty there — reading that skipped every flip in an online game.
    const st = useGameStore.getState();
    if ((st.netMode ? st.confirmedLog.length + st.pendingActions.length : st.log.length) === 0) return;
    // Ascending (not turning back) has its sound, with or without the flight.
    if (card.isFlipped) {
      playSfx(SFX.lordAscend);
      if (ascendVoice) speak(ascendVoice);
      if (ascendAmbience) playSfx(ascendAmbience);
    }
    if (prefersReducedMotion()) return;
    const el = lordCardEl(card.id);
    const from = el?.getBoundingClientRect();
    if (!from || !from.width) return;
    const cardH = Math.max(from.width, from.height);
    setLand(null);
    setCopyGone(false);
    setRun({
      n: Date.now(),
      from: p.flipped,
      to: card.isFlipped,
      exhausted: card.exhausted,
      geom: { from, ...zoomRect(from, layout, cardH * LIFT) },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, card.isFlipped]);

  // The card: up, over, and slammed back down.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!run || !root) return;
    onPhase('lifted');
    const slotOf = (r: DOMRect) => `${overCard(r, run.geom)}${run.exhausted ? ' rotate(90deg)' : ''}`;
    const legs = (slot: string): Keyframe[] => [
      { transform: slot, offset: 0, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      { transform: 'none', offset: at(T.lifted) },
      { transform: 'none', offset: at(T.windFrom), easing: 'cubic-bezier(0.3, 0, 0.5, 1)' },
      // Wound up — then hurled down, accelerating all the way in.
      { transform: 'translateY(-5%) scale(1.05)', offset: at(T.windTo), easing: 'cubic-bezier(0.75, 0, 1, 0.6)' },
      // Impact: squashed a little into the board, then a bounce to rest.
      { transform: `${slot} scale(0.95)`, offset: at(T.impact), easing: 'cubic-bezier(0.25, 1.6, 0.5, 1)' },
      { transform: slot, offset: 1 },
    ];
    const move = root.animate(legs(slotOf(run.geom.from)), { duration: T.settled, fill: 'both' });

    // The turn: accelerating to edge-on (lifting a little), decelerating onto the other face.
    root.querySelector('.lord-flip-inner')?.animate(
      [
        { transform: 'perspective(1400px) rotateY(0deg) scale(1)', offset: 0 },
        { transform: 'perspective(1400px) rotateY(0deg) scale(1)', offset: at(T.turnFrom), easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)' },
        { transform: 'perspective(1400px) rotateY(90deg) scale(1.08)', offset: at(T.edgeOn), easing: 'cubic-bezier(0.1, 0.5, 0.4, 1)' },
        { transform: 'perspective(1400px) rotateY(180deg) scale(1)', offset: at(T.turnTo) },
        { transform: 'perspective(1400px) rotateY(180deg) scale(1)', offset: 1 },
      ],
      { duration: T.settled, fill: 'both' },
    );

    // Its shadow: deep while it's up, tight on landing. Ascending, the new
    // face also comes round in a flash; every landing flashes a little.
    const look = (bright: number, sat: number, y: number, blur: number) =>
      `brightness(${bright}) saturate(${sat}) drop-shadow(0 ${y}px ${blur}px rgba(0, 0, 0, 0.7))`;
    root.animate(
      [
        { filter: look(1, 1, 4, 8), offset: 0 },
        { filter: look(1, 1, 20, 38), offset: at(T.lifted) },
        ...(run.to
          ? [
              { filter: look(1, 1, 20, 38), offset: at(T.turnFrom + 240) },
              { filter: look(1.7, 1.2, 20, 38), offset: at(T.edgeOn) },
              { filter: look(1, 1, 20, 38), offset: at(T.turnTo - 60) },
            ]
          : []),
        { filter: look(1, 1, 30, 50), offset: at(T.windTo) },
        { filter: look(1.3, 1.1, 2, 4), offset: at(T.impact) },
        { filter: look(1, 1, 4, 8), offset: at(T.impact + 160) },
        { filter: look(1, 1, 4, 8), offset: 1 },
      ],
      { duration: T.settled, fill: 'both' },
    );

    if (run.to) {
      // Ascending: light blooms behind the new face and a ring rolls out.
      root.querySelector('.lord-flip-burst')?.animate(
        [
          { opacity: 0, transform: 'scale(0.6)', offset: 0 },
          { opacity: 0, transform: 'scale(0.6)', offset: at(T.turnFrom + 220) },
          { opacity: 1, transform: 'scale(1)', offset: at(T.edgeOn + 20) },
          { opacity: 0.55, transform: 'scale(1.08)', offset: at(T.turnTo) },
          { opacity: 0, transform: 'scale(1.15)', offset: at(T.windTo) },
          { opacity: 0, transform: 'scale(1.15)', offset: 1 },
        ],
        { duration: T.settled, fill: 'both', easing: 'ease-out' },
      );
      root.querySelector('.lord-flip-ring')?.animate(
        [
          { opacity: 0, transform: 'scale(0.92)', offset: 0 },
          { opacity: 0, transform: 'scale(0.92)', offset: at(T.edgeOn - 40) },
          { opacity: 0.95, transform: 'scale(1)', offset: at(T.edgeOn + 20) },
          { opacity: 0, transform: 'scale(1.3)', offset: at(T.windFrom) },
          { opacity: 0, transform: 'scale(1.3)', offset: 1 },
        ],
        { duration: T.settled, fill: 'both', easing: 'ease-out' },
      );
    }

    // Timers rather than onfinish: animation events wait for a rendered frame.
    const timers = [
      // Before the slam, aim it at where the slot is now (the panel re-fits
      // itself round the "Ascended" tag), and set up the impact there.
      window.setTimeout(() => {
        const now = lordCardEl(card.id)?.getBoundingClientRect();
        const target = now?.width ? now : run.geom.from;
        if (now?.width && move.effect instanceof KeyframeEffect) move.effect.setKeyframes(legs(slotOf(now)));
        setLand(target);
      }, T.windFrom),
      // It's down: the card's back in its slot, aura and all. Ascending, it
      // lands with a thud.
      window.setTimeout(() => {
        onPhase('landing');
        if (run.to) playSfx(SFX.lordSlam, lordCardEl(card.id));
      }, T.impact),
      window.setTimeout(() => setCopyGone(true), T.settled),
      window.setTimeout(() => {
        setRun(null);
        setLand(null);
        onPhase(null);
      }, T.fxEnd),
    ];
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      onPhase(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const sparks = useMemo(() => (land ? makeSparks(land.width, land.height, layout.s) : []), [land, layout.s]);

  // The impact: a flash and a shockwave off the slot, sparks and grit thrown
  // out from its edges, and a jolt through the board.
  useLayoutEffect(() => {
    const fx = fxRef.current;
    if (!land || !fx) return;
    const delay = T.impact - T.windFrom;
    fx.querySelector('.lord-slam-flash')?.animate(
      [
        { opacity: 0, transform: 'scale(0.7)' },
        { opacity: 0.85, transform: 'scale(1)', offset: 0.18 },
        { opacity: 0, transform: 'scale(1.35)' },
      ],
      { duration: 520, delay, fill: 'both', easing: 'ease-out' },
    );
    fx.querySelector('.lord-slam-ring')?.animate(
      [
        { opacity: 0.95, transform: 'scale(1)', borderWidth: `${3 * layout.s}px` },
        { opacity: 0, transform: 'scale(1.45, 1.32)', borderWidth: '0.5px' },
      ],
      { duration: 620, delay, fill: 'both', easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)' },
    );
    fx.querySelectorAll<HTMLElement>('.lord-slam-spark').forEach((el, i) => {
      const sp = sparks[i];
      if (!sp) return;
      el.animate(
        [
          { opacity: 1, transform: 'translate(-50%, -50%) scale(1)' },
          { opacity: 1, transform: `translate(calc(-50% + ${sp.dx * 0.7}px), calc(-50% + ${sp.dy * 0.7 - 6 * layout.s}px)) scale(0.9)`, offset: 0.45 },
          { opacity: 0, transform: `translate(calc(-50% + ${sp.dx}px), calc(-50% + ${sp.dy + 10 * layout.s}px)) scale(0.35)` },
        ],
        { duration: sp.dur, delay, fill: 'both', easing: 'cubic-bezier(0.15, 0.7, 0.4, 1)' },
      );
    });
    const j = 3 * layout.s;
    document.querySelector('.board-play-surface')?.animate(
      [
        { translate: '0 0' },
        { translate: `0 ${j}px` },
        { translate: `${-j * 0.6}px ${-j * 0.5}px` },
        { translate: `${j * 0.4}px ${j * 0.3}px` },
        { translate: '0 0' },
      ],
      { duration: 280, delay, easing: 'ease-out' },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [land]);

  if (!run) return null;
  const kind = ascendKind(card.affinity);
  const color = kind ? ASCEND_COLORS[kind].glow : '#e8c977';
  const scale = run.geom.h / getCardDims('lg').h;
  const vars = { '--ascend': color } as React.CSSProperties;
  return createPortal(
    <>
      {land && (
        <div
          ref={fxRef}
          className={`lord-slam${kind === 'prismatic' ? ' is-prismatic' : ''}`}
          style={{ ...vars, left: land.left, top: land.top, width: land.width, height: land.height }}
          aria-hidden="true"
        >
          <div className="lord-slam-flash" />
          <div className="lord-slam-ring" />
          {sparks.map((sp, i) => (
            <span
              key={i}
              className={`lord-slam-spark${sp.grit ? ' is-grit' : ''}`}
              style={{ left: sp.x, top: sp.y, width: sp.size, height: sp.size }}
            />
          ))}
        </div>
      )}
      {!copyGone && (
        <div
          ref={ref}
          key={run.n}
          className={`lord-flip${run.to ? ' is-ascending' : ''}${kind === 'prismatic' ? ' is-prismatic' : ''}`}
          style={{ ...vars, left: run.geom.left, top: run.geom.top, width: run.geom.w, height: run.geom.h }}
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
        </div>
      )}
    </>,
    document.body,
  );
}
