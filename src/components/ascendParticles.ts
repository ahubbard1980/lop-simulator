import { ASCEND_COLORS, type AscendKind } from './ascendPalette';

// The affinity particles shared by an ascended Lord's half of the board
// (AscendedField.tsx) and a Champion's entrance (championEntrance.ts) — the
// same sparks, embers, spores, runes, motes and shards as the Lords' auras
// (LordAura.tsx). Glows are pre-drawn sprites stamped onto a canvas.

export type Shape = 'mote' | 'spark' | 'ember' | 'smoke' | 'leaf' | 'rune' | 'shard';

export interface Particle {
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

export interface Mix {
  shape: Shape;
  count: number;
}

export const MIXES: Record<AscendKind, Mix[]> = {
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
export function glowSprite(color: string, soft = false): HTMLCanvasElement {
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

export function makeParticle(kind: AscendKind, shape: Shape, w: number, h: number, k: number, fresh: boolean): Particle {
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

/** Moves a particle on by `dt` seconds; `t` is the clock (for its sway), `k` the board scale. */
export function stepParticle(p: Particle, dt: number, t: number, k: number) {
  p.age += dt;
  p.x += (p.vx + Math.sin(t * p.sway + p.phase) * 6 * k) * dt;
  p.y += p.vy * dt;
  p.rot += p.vr * dt;
}

/**
 * Sizes a canvas's pixels for `w`×`h` CSS pixels at the screen's density
 * (capped — these are soft glows, and a big canvas at 2× is a lot to clear
 * every frame) and sets the context to draw in CSS pixels.
 */
export function sizeCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, w: number, h: number, maxDpr: number) {
  const dpr = Math.min(maxDpr, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

export function drawParticle(ctx: CanvasRenderingContext2D, p: Particle, t: number) {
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


/** A Champion's entrance: fewer particles than a whole ascended half, flung off the card's edges. */
export const BURST_MIXES: Record<AscendKind, Mix[]> = {
  chaos: [
    { shape: 'spark', count: 30 },
    { shape: 'mote', count: 10 },
  ],
  corruption: [
    { shape: 'smoke', count: 7 },
    { shape: 'ember', count: 28 },
  ],
  primal: [
    { shape: 'leaf', count: 14 },
    { shape: 'mote', count: 18 },
  ],
  arcane: [
    { shape: 'rune', count: 9 },
    { shape: 'mote', count: 24 },
  ],
  divinity: [
    { shape: 'mote', count: 32 },
    { shape: 'spark', count: 8 },
  ],
  prismatic: [
    { shape: 'shard', count: 28 },
    { shape: 'mote', count: 10 },
  ],
};

const BURST_SPEED: Record<Shape, [number, number]> = {
  spark: [90, 190],
  ember: [35, 85],
  smoke: [8, 22],
  leaf: [35, 75],
  rune: [10, 26],
  shard: [55, 115],
  mote: [25, 65],
};
const BURST_LIFE: Record<Shape, [number, number]> = {
  spark: [0.45, 0.95],
  ember: [0.9, 1.6],
  smoke: [1.1, 1.7],
  leaf: [1.1, 1.7],
  rune: [0.9, 1.5],
  shard: [0.8, 1.3],
  mote: [0.8, 1.4],
};

/** A burst particle: (vx, vy) starts as a fling and eases back to its kind's own drift (dx, dy). */
export interface BurstParticle extends Particle {
  dx: number;
  dy: number;
}

/**
 * A particle flung outward from a random point on the edge of a w×h card
 * centred at (cx, cy) and turned `rot` radians — slowing to its kind's own
 * drift (embers still rise, leaves still fall).
 */
export function makeBurstParticle(kind: AscendKind, shape: Shape, cx: number, cy: number, w: number, h: number, rot: number, k: number): BurstParticle {
  const p = makeParticle(kind, shape, 0, 0, k, false);
  let d = Math.random() * 2 * (w + h);
  let lx: number;
  let ly: number;
  let nx: number;
  let ny: number;
  if (d < w) [lx, ly, nx, ny] = [d - w / 2, -h / 2, 0, -1];
  else if ((d -= w) < h) [lx, ly, nx, ny] = [w / 2, d - h / 2, 1, 0];
  else if ((d -= h) < w) [lx, ly, nx, ny] = [w / 2 - d, h / 2, 0, 1];
  else [lx, ly, nx, ny] = [-w / 2, h / 2 - (d - w), -1, 0];
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  p.x = cx + lx * c - ly * s;
  p.y = cy + lx * s + ly * c;
  const speed = rand(...BURST_SPEED[shape]) * k;
  const dx = p.vx;
  const dy = p.vy;
  p.vx = (nx * c - ny * s) * speed + dx;
  p.vy = (nx * s + ny * c) * speed + dy;
  p.life = rand(...BURST_LIFE[shape]);
  // Already part-lit: a burst shouldn't spend a fifth of its life fading in.
  p.age = p.life * 0.1;
  if (shape === 'smoke') p.size = rand(28, 56) * k;
  if (shape === 'rune') p.size = rand(11, 16) * k;
  return { ...p, dx, dy };
}
