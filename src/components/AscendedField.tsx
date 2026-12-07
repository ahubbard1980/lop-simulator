import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import type { PlayerId } from '../engine/types';
import { useBoardLayout } from './boardScale';
import { prefersReducedMotion } from './landFlight';
import { ASCEND_COLORS, ascendKind, type AscendKind } from './ascendPalette';
import { MIXES, drawParticle, makeParticle, type Particle } from './ascendParticles';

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

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let w = 0;
    let h = 0;
    const k = Math.max(0.6, s);
    let parts: Particle[] = [];
    const fill = () => {
      parts = MIXES[kind].flatMap((m) => Array.from({ length: m.count }, () => makeParticle(kind, m.shape, w, h, k, true)));
    };
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const first = w === 0;
      w = r.width;
      h = r.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (first) fill();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < parts.length; i += 1) {
        const p = parts[i];
        p.age += dt;
        if (p.age >= p.life || p.y < -40 || p.y > h + 40 || p.x < -60 || p.x > w + 60) {
          parts[i] = makeParticle(kind, p.shape, w, h, k, false);
          continue;
        }
        p.x += (p.vx + Math.sin(t * p.sway + p.phase) * 6 * k) * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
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
  }, [kind, s]);

  return <canvas ref={ref} className="ascended-field-canvas" />;
}

const LEAVE_MS = 900;

/** The ascended-side treatment for `player`'s half of the board; `lordSide` is where their Nexus Lord sits. */
export function AscendedField({ player, lordSide }: { player: PlayerId; lordSide: 'left' | 'right' }) {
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

  if (!shownKind) return null;
  const color = ASCEND_COLORS[shownKind].glow;
  return (
    <div
      className={`ascended-field ascended-field-${shownKind} ascended-field-${lordSide}${ascended ? '' : ' is-leaving'}`}
      style={{ '--ascend': color } as React.CSSProperties}
      aria-hidden="true"
    >
      <div className="ascended-field-wash" />
      {!prefersReducedMotion() && <ParticleCanvas kind={shownKind} />}
    </div>
  );
}
