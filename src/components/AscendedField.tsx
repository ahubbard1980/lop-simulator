import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import type { PlayerId } from '../engine/types';
import { STEP_MS, useEffects } from '../effects';
import { useBoardLayout } from './boardScale';
import { prefersReducedMotion } from './landFlight';
import { ASCEND_COLORS, ascendKind, type AscendKind } from './ascendPalette';
import { MIXES, drawParticle, makeParticle, sizeCanvas, stepParticle, type Particle } from './ascendParticles';

// While a player's Nexus Lord is ascended, their half of the board takes on
// its affinity: a slow wash of its colour rising from the Lord's side, and
// the same kind of particles its aura gives off (LordAura.tsx) drifting
// through the whole half, behind the cards —
//   Chaos       electric violet-pink sparks, flickering, streaking upward
//   Corruption  embers rising through drifting dark smoke
//   Primal      spores floating up, leaves tumbling down and across
//   Arcane      silver-blue motes and faint runes that surface and fade
//   Divinity    gold motes and dust, twinkling as they rise
//   Prismatic   little rainbow shards turning as they drift
//
// One canvas per half (particles: ascendParticles.ts).

function ParticleCanvas({ kind }: { kind: AscendKind }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { s } = useBoardLayout();
  // Read live by the loop, so resizing the window doesn't restart (and
  // reshuffle) the particles.
  const kRef = useRef(Math.max(0.6, s));
  useEffect(() => {
    kRef.current = Math.max(0.6, s);
  }, [s]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let w = 0;
    let h = 0;
    let parts: Particle[] = [];
    const fill = () => {
      parts = MIXES[kind].flatMap((m) => Array.from({ length: m.count }, () => makeParticle(kind, m.shape, w, h, kRef.current, true)));
    };
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const first = w === 0;
      w = r.width;
      h = r.height;
      // A whole board half: soft glows don't need more than 1×.
      sizeCanvas(canvas, ctx, w, h, 1);
      if (first) fill();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      // Balanced: it moves as often as the rest of the background does.
      if (useEffects.getState().level === 'balanced' && now - last < STEP_MS - 4) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      const k = kRef.current;
      for (let i = 0; i < parts.length; i += 1) {
        const p = parts[i];
        stepParticle(p, dt, t, k);
        if (p.age >= p.life || p.y < -40 || p.y > h + 40 || p.x < -60 || p.x > w + 60) {
          parts[i] = makeParticle(kind, p.shape, w, h, k, false);
          continue;
        }
        drawParticle(ctx, p, t);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [kind]);

  return <canvas ref={ref} className="ascended-field-canvas" />;
}

const LEAVE_MS = 900;

/** The ascended-side treatment for `player`'s half of the board (`half`: which half of the screen it covers). */
export function AscendedField({ player, half }: { player: PlayerId; half: 'top' | 'bottom' }) {
  const lord = useGameStore((st) =>
    st.state ? Object.values(st.state.cards).find((c) => c.zone === 'nexusLord' && c.owner === player) : undefined,
  );
  const kind = ascendKind(lord?.affinity);
  const ascended = !!lord?.isFlipped && !!kind;
  // Stays up a moment after the Lord turns back, to fade out.
  const [shownKind, setShownKind] = useState<AscendKind | null>(ascended ? kind : null);
  useEffect(() => {
    if (ascended) {
      setShownKind(kind);
      return;
    }
    const t = window.setTimeout(() => setShownKind(null), LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [ascended, kind]);

  const still = useEffects((s) => s.level === 'low') || prefersReducedMotion();

  if (!shownKind) return null;
  const color = ASCEND_COLORS[shownKind].glow;
  return (
    <div
      className={`ascended-field ascended-field-${shownKind} ascended-field-${half}${ascended ? '' : ' is-leaving'}`}
      style={{ '--ascend': color } as React.CSSProperties}
      aria-hidden="true"
    >
      <div className="ascended-field-wash" />
      {!still && <ParticleCanvas kind={shownKind} />}
    </div>
  );
}
