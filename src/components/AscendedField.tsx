import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import type { PlayerId } from '../engine/types';
import { useBoardLayout } from './boardScale';
import { prefersReducedMotion } from './landFlight';
import { ASCEND_COLORS, ascendKind, type AscendKind } from './ascendPalette';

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
// One canvas per half; glows are pre-drawn sprites, so it stays cheap.

type Shape = 'mote' | 'spark' | 'ember' | 'smoke' | 'leaf' | 'rune' | 'shard';

interface Particle {
  shape: Shape;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
  /** Sway phase/frequency, for drifting side to side. */
  phase: number;
  sway: number;
  glyph?: string;
}

interface Mix {
  shape: Shape;
  count: number;
}

const MIXES: Record<AscendKind, Mix[]> = {
  chaos: [
    { shape: 'spark', count: 34 },
    { shape: 'mote', count: 14 },
  ],
  corruption: [
    { shape: 'smoke', count: 9 },
    { shape: 'ember', count: 38 },
  ],
  primal: [
    { shape: 'mote', count: 30 },
    { shape: 'leaf', count: 12 },
  ],
  arcane: [
    { shape: 'mote', count: 36 },
    { shape: 'rune', count: 9 },
  ],
  divinity: [
    { shape: 'mote', count: 48 },
    { shape: 'spark', count: 6 },
  ],
  prismatic: [
    { shape: 'shard', count: 30 },
    { shape: 'mote', count: 16 },
  ],
};

const RUNES = ['ᚠ', 'ᚱ', 'ᛟ', 'ᛉ', 'ᚨ', 'ᛞ', 'ᛗ', 'ᚹ', 'ᛇ', 'ᛝ'];
const LEAF_COLORS = ['#6fbf5a', '#4f9a45', '#8d6a3c', '#a9c25a'];

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

const spriteCache = new Map<string, HTMLCanvasElement>();
/** A soft round glow in `color`, bright at the centre — drawn once, stamped many times. */
function glowSprite(color: string, soft = false): HTMLCanvasElement {
  const key = `${color}|${soft}`;
  const hit = spriteCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  if (soft) {
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
  } else {
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.12, color);
    grad.addColorStop(0.4, `${color}55`);
    grad.addColorStop(1, `${color}00`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  spriteCache.set(key, c);
  return c;
}

function makeParticle(kind: AscendKind, shape: Shape, w: number, h: number, k: number, fresh: boolean): Particle {
  const colors = ASCEND_COLORS[kind].particles;
  const p: Particle = {
    shape,
    x: rand(0, w),
    y: rand(0, h),
    vx: 0,
    vy: 0,
    age: 0,
    life: rand(5, 11),
    size: rand(1.3, 3) * k,
    rot: rand(0, Math.PI * 2),
    vr: 0,
    color: pick(colors),
    phase: rand(0, Math.PI * 2),
    sway: rand(0.3, 0.9),
  };
  switch (shape) {
    case 'mote':
      p.vy = -rand(8, 24) * k;
      p.vx = rand(-4, 4) * k;
      break;
    case 'spark':
      p.vy = -rand(30, 75) * k;
      p.vx = rand(-12, 12) * k;
      p.life = rand(1.6, 3.6);
      p.size = rand(1.1, 2.2) * k;
      break;
    case 'ember':
      p.vy = -rand(14, 36) * k;
      p.vx = rand(-6, 6) * k;
      p.life = rand(3, 7);
      p.size = rand(1.1, 2.4) * k;
      break;
    case 'smoke':
      p.vy = -rand(4, 10) * k;
      p.vx = rand(-5, 5) * k;
      p.life = rand(9, 16);
      p.size = rand(50, 110) * k;
      p.color = 'rgba(58, 18, 66, 0.55)';
      break;
    case 'leaf':
      p.vy = rand(8, 20) * k;
      p.vx = rand(6, 18) * k * (Math.random() < 0.5 ? -1 : 1);
      p.vr = rand(-1.4, 1.4);
      p.life = rand(8, 14);
      p.size = rand(5, 8) * k;
      p.color = pick(LEAF_COLORS);
      break;
    case 'rune':
      p.vy = -rand(3, 8) * k;
      p.life = rand(4, 7);
      p.size = rand(13, 20) * k;
      p.glyph = pick(RUNES);
      break;
    case 'shard':
      p.vy = -rand(8, 20) * k;
      p.vx = rand(-6, 6) * k;
      p.vr = rand(-1.6, 1.6);
      p.size = rand(2.5, 5) * k;
      break;
  }
  // The first fill starts part-way through each life, so nothing pulses in step.
  if (fresh) p.age = rand(0, p.life);
  // Rising things enter from the bottom edge (or anywhere, at first); falling leaves from the top.
  else if (shape === 'leaf') p.y = -10;
  else if (shape !== 'rune') p.y = h + rand(0, 20);
  return p;
}

function drawParticle(ctx: CanvasRenderingContext2D, p: Particle, t: number) {
  // Fade in over the first fifth of its life, out over the last third.
  const u = p.age / p.life;
  let a = Math.min(1, u / 0.2, (1 - u) / 0.33);
  if (a <= 0) return;
  switch (p.shape) {
    case 'mote': {
      a *= 0.55 + 0.45 * Math.sin(t * 2.2 + p.phase);
      const s = p.size * 9;
      ctx.globalAlpha = a;
      ctx.drawImage(glowSprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
      break;
    }
    case 'spark':
    case 'ember': {
      if (p.shape === 'spark') a *= Math.random() < 0.12 ? 0.25 : 1;
      const s = p.size * 10;
      ctx.globalAlpha = a;
      ctx.drawImage(glowSprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(0.6, p.size * 0.6);
      ctx.globalAlpha = a * 0.7;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      const tail = p.shape === 'spark' ? 0.07 : 0.05;
      ctx.lineTo(p.x - p.vx * tail, p.y - p.vy * tail);
      ctx.stroke();
      break;
    }
    case 'smoke': {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = a * 0.5;
      const s = p.size;
      ctx.drawImage(glowSprite(p.color, true), p.x - s / 2, p.y - s / 2, s, s);
      ctx.globalCompositeOperation = 'lighter';
      break;
    }
    case 'leaf': {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = a * 0.75;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      // Tumbling: squash one way as it turns.
      ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.sin(t * 1.3 + p.phase)));
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(20, 40, 15, 0.5)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-p.size, 0);
      ctx.lineTo(p.size, 0);
      ctx.stroke();
      ctx.restore();
      ctx.globalCompositeOperation = 'lighter';
      break;
    }
    case 'rune': {
      const s = p.size * 2.6;
      ctx.globalAlpha = a * 0.35;
      ctx.drawImage(glowSprite(p.color), p.x - s / 2, p.y - s / 2, s, s);
      ctx.globalAlpha = a * 0.55;
      ctx.fillStyle = p.color;
      ctx.font = `${p.size}px serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.glyph ?? '', p.x, p.y);
      break;
    }
    case 'shard': {
      const hue = (t * 40 + p.phase * 57) % 360;
      ctx.globalAlpha = a * 0.8;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = `hsl(${hue}, 95%, 72%)`;
      ctx.beginPath();
      ctx.moveTo(0, -p.size * 1.4);
      ctx.lineTo(p.size * 0.6, 0);
      ctx.lineTo(0, p.size * 1.4);
      ctx.lineTo(-p.size * 0.6, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      break;
    }
  }
}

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
