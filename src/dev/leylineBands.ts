import type { AscendKind } from '../components/ascendPalette';
import { drawParticle, glowSprite, makeParticle, type Particle, type Shape } from '../components/ascendParticles';

// The five Leylines as wide bands of magic — the end-of-match screen's
// backdrop (components/LeylineBackdrop.tsx). Not drawn live: this renders it
// frame by frame into a video (dev/outroRender.ts → public/outro/), since the
// full-quality weave costs more than a frame's worth of time to draw.
//
// Each band runs off both edges of the screen, undulating and weaving over and
// under the others, with a rough, grainy body in its own colours and the
// character of its affinity:
//   Divinity    holy — a burning white-gold core, beams of light fanning out
//               across it, star-glints flaring
//   Arcane      geometric — crisp parallel rails, a lattice strung between
//               them, sigils (hexagon, triangle, diamond, circle) gliding along
//   Chaos       raw lightning — filaments writhing through it, arcs leaping
//               off its edges, an uneven flicker
//   Corruption  blackened and smoking — molten fissures glowing through,
//               embers rising
//   Primal      braided bark and vine — strands twisting round each other,
//               thorns along them, spores and leaves
// and mist along both edges in its own colours, thick where it leaves the band
// and thinning fast as it drifts out.
//
// The weave: each band is drawn whole on a layer of its own, so nothing ever
// cuts across it. All five are laid down and dimmed a little — that's
// "behind". Then, along each band, a depth rises and falls; where it's high,
// that stretch is laid over the others again at full strength, with a soft
// shadow, through a mask that fades in and out over a good length of the band.
//
// Seamless looping: every motion repeats exactly every LOOP_S seconds (each
// speed is a whole number of turns per loop), and the particles and mist are
// spawned from a random sequence seeded by the frame's place in the loop — so
// once running, frame n and frame n + one loop are identical.

type BandKind = Exclude<AscendKind, 'prismatic'>;

export const LOOP_S = 30;
/** One turn per loop (rad/s): every speed below is a whole multiple of it. */
const W0 = (Math.PI * 2) / LOOP_S;

interface Wave {
  /** Amplitude as a fraction of the screen height, cycles along the band, turns per loop, phase. */
  amp: number;
  cycles: number;
  turns: number;
  phase: number;
}

interface BandDef {
  kind: BandKind;
  /** Direction it runs (deg) — it also grows in from that end. */
  angle: number;
  /** Sideways from the screen's centre, as a fraction of its height. */
  offset: number;
  waves: Wave[];
  /** The over/under: cycles of depth along the band, turns per loop, phase. */
  depth: [number, number, number];
  /** Half-width as a fraction of the screen's shorter side. */
  half: number;
  /** When it starts growing in, from the start of the intro (s). */
  delay: number;
  /** What it sheds, per second (whole numbers, so the schedule repeats each loop). */
  shed: { shape: Shape; rate: number }[];
}

const BANDS: BandDef[] = [
  {
    kind: 'divinity',
    angle: 4,
    offset: -0.04,
    waves: [
      { amp: 0.17, cycles: 0.8, turns: 2, phase: 0.3 },
      { amp: 0.05, cycles: 2.1, turns: -3, phase: 1.1 },
    ],
    depth: [1.3, 1, 0.0],
    half: 0.058,
    delay: 0.15,
    shed: [{ shape: 'mote', rate: 44 }],
  },
  {
    kind: 'arcane',
    angle: 180 + 22,
    offset: 0.1,
    waves: [
      { amp: 0.14, cycles: 0.7, turns: -2, phase: 2.0 },
      { amp: 0.04, cycles: 1.9, turns: 3, phase: 0.4 },
    ],
    depth: [1.6, -1, 1.3],
    half: 0.05,
    delay: 0.35,
    shed: [{ shape: 'mote', rate: 18 }, { shape: 'rune', rate: 4 }],
  },
  {
    kind: 'chaos',
    angle: -20,
    offset: 0.06,
    waves: [
      { amp: 0.16, cycles: 0.9, turns: 2, phase: 4.0 },
      { amp: 0.05, cycles: 2.6, turns: -4, phase: 2.2 },
    ],
    depth: [1.2, 2, 2.6],
    half: 0.05,
    delay: 0.55,
    shed: [{ shape: 'ember', rate: 40 }],
  },
  {
    kind: 'corruption',
    angle: 180 - 14,
    offset: -0.12,
    waves: [
      { amp: 0.15, cycles: 0.75, turns: -2, phase: 5.1 },
      { amp: 0.06, cycles: 1.7, turns: 2, phase: 3.3 },
    ],
    depth: [1.5, -1, 4.0],
    half: 0.056,
    delay: 0.75,
    shed: [{ shape: 'ember', rate: 36 }, { shape: 'smoke', rate: 4 }],
  },
  {
    kind: 'primal',
    angle: 12,
    offset: 0.16,
    waves: [
      { amp: 0.13, cycles: 0.85, turns: 2, phase: 1.4 },
      { amp: 0.05, cycles: 2.3, turns: -3, phase: 5.0 },
    ],
    depth: [1.4, 2, 5.2],
    half: 0.054,
    delay: 0.95,
    shed: [{ shape: 'mote', rate: 16 }, { shape: 'leaf', rate: 6 }],
  },
];

/** Points along each band; it reaches this many screen-diagonals end to end. */
const N = 160;
const SPAN = 1.35;
/** How long each band takes to grow in (s); the intro lasts until the last one has. */
const GROW_S = 1.7;
export const INTRO_S = 3;
const MAX_PARTICLES = 900;
/** How much a band is dimmed where it passes behind. */
const BEHIND_DIM = 0.3;
/** The over/under masks: drawn this much smaller than the screen, then blurred — soft once scaled up. */
const MASK_SCALE = 1 / 6;
/** Depth levels the mask fades in across — from just under zero to just over. */
const MASK_RAMP = [-0.27, -0.18, -0.09, 0, 0.09, 0.18, 0.27];
const SHADOW_DROP = 8;
const SHADOW_ALPHA = 0.5;

/** The grit: each band's body is painted with its own noisy texture. */
const GRAIN: Record<BandKind, { base: string; dark: string; light: string; fleck?: string; grid?: string }> = {
  divinity: { base: '#d8a63a', dark: '#8a5f14', light: '#fff4c8', fleck: '#ffffff' },
  arcane: { base: '#1c3766', dark: '#0a1630', light: '#6fa8e8', grid: 'rgba(170, 215, 255, 0.22)' },
  chaos: { base: '#5e1470', dark: '#22052c', light: '#ff6fd0', fleck: '#ffd6fb' },
  corruption: { base: '#2a0a0a', dark: '#070203', light: '#5e1a10', fleck: '#ff6a1f' },
  primal: { base: '#2c5422', dark: '#12260f', light: '#86c060', fleck: '#6b4a2a' },
};
const GRAIN_SIZE = 160;

/** The edge mist: how thick, per band, in the band's own colours (mostly its base). */
const MIST_ALPHA: Record<BandKind, number> = { divinity: 0.72, arcane: 0.7, chaos: 0.72, corruption: 0.75, primal: 0.7 };
const mistColors = (kind: BandKind) => {
  const g = GRAIN[kind];
  return [g.base, g.base, g.base, g.light, g.dark];
};
/** Mist puffs leaving each band per second, and how long each lasts (s). */
const MIST_RATE = 760;
const MIST_LIFE: [number, number] = [0.45, 1.05];

interface Mist {
  i: number;
  side: number;
  along: number;
  va: number;
  out: number;
  size: number;
  grow: number;
  age: number;
  life: number;
  color: string;
}

interface Pt {
  x: number;
  y: number;
}

const hash = (a: number, b: number) => {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
};
const mod = (n: number, m: number) => ((n % m) + m) % m;
const smoothstep = (u: number) => u * u * (3 - 2 * u);
const easeOut = (u: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, u)), 3);

/**
 * A value in 0..1 for `key` that drifts smoothly to a new random value `rate`
 * times a second — jagged from key to key, never jumping frame to frame, and
 * the same again every loop.
 */
function wander(key: number, salt: number, t: number, rate: number): number {
  const cells = Math.round(rate * LOOP_S);
  const time = t * rate;
  const k = Math.floor(time);
  const f = smoothstep(time - k);
  return hash(key, mod(k, cells) * 7.31 + salt) * (1 - f) + hash(key, mod(k + 1, cells) * 7.31 + salt) * f;
}

/** mulberry32: a small seeded random sequence. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGrain(kind: BandKind, rnd: () => number): HTMLCanvasElement {
  const g = GRAIN[kind];
  const S = GRAIN_SIZE;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = g.base;
  ctx.fillRect(0, 0, S, S);
  // Mottling: soft blotches of dark and light — wrapped at the edges, so the tile repeats seamlessly.
  const wrapped = (x: number, y: number, draw: (x: number, y: number) => void) => {
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) draw(x + dx, y + dy);
  };
  for (let i = 0; i < 70; i += 1) {
    const r = 6 + rnd() * 22;
    ctx.globalAlpha = 0.18 + rnd() * 0.25;
    ctx.fillStyle = rnd() < 0.55 ? g.dark : g.light;
    wrapped(rnd() * S, rnd() * S, (x, y) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  // Scratches.
  ctx.lineWidth = 1;
  for (let i = 0; i < 46; i += 1) {
    ctx.globalAlpha = 0.25 + rnd() * 0.35;
    ctx.strokeStyle = rnd() < 0.5 ? g.dark : g.light;
    const a = rnd() * Math.PI;
    const l = 4 + rnd() * 16;
    wrapped(rnd() * S, rnd() * S, (x, y) => {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      ctx.stroke();
    });
  }
  if (g.grid) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = g.grid;
    for (let v = 0; v <= S; v += 20) {
      ctx.beginPath();
      ctx.moveTo(v, 0);
      ctx.lineTo(v, S);
      ctx.moveTo(0, v);
      ctx.lineTo(S, v);
      ctx.stroke();
    }
  }
  if (g.fleck) {
    ctx.fillStyle = g.fleck;
    for (let i = 0; i < 90; i += 1) {
      ctx.globalAlpha = 0.3 + rnd() * 0.6;
      ctx.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
    }
  }
  // Fine per-pixel grain over the lot.
  ctx.globalAlpha = 1;
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * 46;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** A beam of holy light, bright at its base and fading out along its length. */
function makeBeam(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 48;
  c.height = 192;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 192);
  grad.addColorStop(0, 'rgba(255, 248, 220, 0.55)');
  grad.addColorStop(0.45, 'rgba(255, 226, 140, 0.22)');
  grad.addColorStop(1, 'rgba(255, 214, 107, 0)');
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(24 - 7, 0);
  g.lineTo(24 + 7, 0);
  g.lineTo(48, 192);
  g.lineTo(0, 192);
  g.closePath();
  g.fill();
  return c;
}

/** The backdrop the bands are drawn over (baked into the video). */
export const BACKDROP = '#060709';

export interface LeylineRenderer {
  /** Frames per loop at `fps`. */
  frames: number;
  /**
   * Moves the scene on one frame and draws it onto `out` (w×h). Frames must
   * be rendered in order, one after another: `f` < 0 is the intro (the bands
   * growing in; it ends at -1), 0 and up the loop. Start well before the
   * first frame wanted (see warmupFrames) so the mist and particles are
   * already in full flow.
   */
  render: (f: number, out: CanvasRenderingContext2D) => void;
  /** Frames of run-up before the first frame wanted, for the particles to fill in. */
  warmupFrames: number;
}

/** A renderer for a w×h video at `fps`, drawing internally at `ss`× for smooth edges. */
export function createLeylineRenderer(w: number, h: number, fps: number, ss: number): LeylineRenderer {
  const frames = Math.round(LOOP_S * fps);
  const introFrames = Math.round(INTRO_S * fps);
  const dt = 1 / fps;
  const unit = Math.min(w, h);
  const W = Math.round(w * ss);
  const Hpx = Math.round(h * ss);

  const surface = (cw: number, ch: number) => {
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    return { c, g: c.getContext('2d')! };
  };
  // Everything is drawn in screen units (w×h) on supersampled canvases.
  const scene = surface(W, Hpx);
  scene.g.setTransform(ss, 0, 0, ss, 0, 0);
  const layers = BANDS.map(() => {
    const l = surface(W, Hpx);
    l.g.setTransform(ss, 0, 0, ss, 0, 0);
    return l;
  });
  const mw = Math.ceil(w * MASK_SCALE) + 2;
  const mh = Math.ceil(h * MASK_SCALE) + 2;
  const fronts = BANDS.map(() => surface(mw, mh));
  const shades = BANDS.map(() => surface(mw, mh));
  const blurTmp = surface(mw, mh);

  let ctx: CanvasRenderingContext2D = scene.g;

  const grainRnd = seeded(20251207);
  const patterns = new Map<BandKind, CanvasPattern>();
  for (const b of BANDS) {
    const p = ctx.createPattern(makeGrain(b.kind, grainRnd), 'repeat');
    if (p) patterns.set(b.kind, p);
  }
  const beam = makeBeam();

  const pts: Pt[][] = BANDS.map(() => Array.from({ length: N + 1 }, () => ({ x: 0, y: 0 })));
  const nrm: Pt[][] = BANDS.map(() => Array.from({ length: N + 1 }, () => ({ x: 0, y: 0 })));
  const depth: number[][] = BANDS.map(() => new Array<number>(N + 1).fill(0));
  const particles: (Particle & { i: number; bi: number })[] = [];
  const mists: Mist[][] = BANDS.map(() => []);

  const layout = (bi: number, t: number) => {
    const b = BANDS[bi];
    const a = ((b.angle + 5 * Math.sin(W0 * t + b.depth[2])) * Math.PI) / 180;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const L = Math.hypot(w, h) * SPAN;
    const cx = w * 0.5 - uy * b.offset * h;
    const cy = h * 0.45 + ux * b.offset * h;
    const P = pts[bi];
    for (let i = 0; i <= N; i += 1) {
      const s = i / N;
      let side = 0;
      for (const wv of b.waves) side += wv.amp * h * Math.sin(Math.PI * 2 * wv.cycles * s + wv.turns * W0 * t + wv.phase);
      const along = (s - 0.5) * L;
      P[i].x = cx + ux * along - uy * side;
      P[i].y = cy + uy * along + ux * side;
      depth[bi][i] = Math.sin(Math.PI * 2 * b.depth[0] * s + b.depth[1] * W0 * t + b.depth[2]);
    }
    for (let i = 0; i <= N; i += 1) {
      const p0 = P[Math.max(0, i - 1)];
      const p1 = P[Math.min(N, i + 1)];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy) || 1;
      nrm[bi][i].x = -dy / len;
      nrm[bi][i].y = dx / len;
    }
  };

  // --- tracing ---------------------------------------------------------------
  const bufX = new Float64Array(N + 3);
  const bufY = new Float64Array(N + 3);
  let tn = 0;
  const push = (bi: number, x: number, off?: (i: number) => number) => {
    const P = pts[bi];
    const M = nrm[bi];
    const i0 = Math.min(N - 1, Math.floor(x));
    const f = x - i0;
    const o = off ? (f > 0 ? off(i0) * (1 - f) + off(i0 + 1) * f : off(i0)) : 0;
    const nx = M[i0].x + (M[i0 + 1].x - M[i0].x) * f;
    const ny = M[i0].y + (M[i0 + 1].y - M[i0].y) * f;
    bufX[tn] = P[i0].x + (P[i0 + 1].x - P[i0].x) * f + nx * o;
    bufY[tn] = P[i0].y + (P[i0 + 1].y - P[i0].y) * f + ny * o;
    tn += 1;
  };
  /** Band `bi` from `a` to `b` (fractional), `off(i)` px to its side, as a smooth curve. */
  const trace = (bi: number, a: number, b: number, off?: (i: number) => number) => {
    tn = 0;
    push(bi, a, off);
    for (let i = Math.floor(a) + 1; i < b; i += 1) push(bi, i, off);
    push(bi, b, off);
    ctx.beginPath();
    ctx.moveTo(bufX[0], bufY[0]);
    if (tn === 2) {
      ctx.lineTo(bufX[1], bufY[1]);
      return;
    }
    for (let k = 1; k < tn - 1; k += 1) {
      const last = k === tn - 2;
      ctx.quadraticCurveTo(bufX[k], bufY[k], last ? bufX[k + 1] : (bufX[k] + bufX[k + 1]) / 2, last ? bufY[k + 1] : (bufY[k] + bufY[k + 1]) / 2);
    }
  };
  const stroke = (color: string | CanvasPattern, width: number, alpha: number, mode: GlobalCompositeOperation = 'source-over') => {
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  const polygon = (x: number, y: number, r: number, sides: number, rot: number) => {
    ctx.beginPath();
    for (let k = 0; k <= sides; k += 1) {
      const a = rot + (k / sides) * Math.PI * 2;
      if (k === 0) ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      else ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
  };

  const drawMist = (bi: number, end: number, H: number) => {
    const P = pts[bi];
    const M = nrm[bi];
    const peak = MIST_ALPHA[BANDS[bi].kind];
    ctx.globalCompositeOperation = 'source-over';
    for (const m of mists[bi]) {
      if (m.i >= end) continue;
      const u = m.age / m.life;
      const a2 = peak * Math.min(1, u / 0.06) * Math.pow(1 - u, 2);
      if (a2 <= 0.004) continue;
      const d = H * (0.72 + m.out * m.age * (1 - 0.3 * u));
      const r = H * m.size * (1 + m.grow * u);
      const tx = -M[m.i].y;
      const ty = M[m.i].x;
      const x = P[m.i].x + M[m.i].x * d * m.side + tx * m.along;
      const y = P[m.i].y + M[m.i].y * d * m.side + ty * m.along;
      ctx.globalAlpha = a2;
      ctx.drawImage(glowSprite(m.color, true), x - r, y - r, r * 2, r * 2);
    }
  };

  /** Band `bi`, up to `end`, whole, with its affinity's treatment and its mist. */
  const drawBand = (bi: number, end: number, H: number, t: number) => {
    const a = 0;
    const b = end;
    const band = BANDS[bi];
    const P = pts[bi];
    const M = nrm[bi];
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';

    trace(bi, a, b);
    switch (band.kind) {
      case 'divinity':
        stroke('#ffe28a', H * 5, 0.09, 'lighter');
        trace(bi, a, b);
        stroke('#fff4c8', H * 3, 0.1, 'lighter');
        break;
      case 'arcane':
        stroke('#4f8fe0', H * 3.2, 0.1, 'lighter');
        break;
      case 'chaos':
        stroke('#b04cff', H * 3.6, 0.09 + 0.09 * wander(2, 77 + bi, t, 5), 'lighter');
        break;
      case 'corruption':
        stroke('rgba(16, 4, 6, 1)', H * 3.4, 0.45);
        trace(bi, a, b);
        stroke('#ff3d1a', H * 2.8, 0.07, 'lighter');
        break;
      case 'primal':
        stroke('#4f9a45', H * 3, 0.1, 'lighter');
        break;
    }

    const pat = patterns.get(band.kind);
    if (pat) {
      trace(bi, a, b);
      stroke(pat, H * 2, 0.95);
    }
    const rough = (sign: number) => (i: number) => sign * H * (0.94 + 0.08 * hash(i, bi + sign));
    trace(bi, a, b, rough(1));
    stroke('rgba(0, 0, 0, 0.3)', 2, 1);
    trace(bi, a, b, rough(-1));
    stroke('rgba(0, 0, 0, 0.3)', 2, 1);

    const i0 = Math.ceil(a);
    const i1 = Math.floor(b);
    switch (band.kind) {
      case 'divinity': {
        trace(bi, a, b);
        stroke('#fff1b0', H * 0.9, 0.5, 'lighter');
        trace(bi, a, b);
        stroke('#ffffff', H * 0.32, 0.85, 'lighter');
        // Beams of holy light fanning out from it.
        ctx.globalCompositeOperation = 'lighter';
        for (let i = i0; i <= i1; i += 1) {
          if (i % 4 !== 0) continue;
          const pulse = 0.5 + 0.5 * Math.sin(10 * W0 * t + i * 1.37);
          const len = H * (1.1 + 1.3 * pulse);
          const p = P[i];
          const n = M[i];
          const bw = H * 0.78;
          ctx.globalAlpha = 0.35 + 0.65 * pulse;
          for (const sgn of [1, -1]) {
            ctx.save();
            ctx.translate(p.x + n.x * H * 0.3 * sgn, p.y + n.y * H * 0.3 * sgn);
            ctx.rotate(Math.atan2(n.y * sgn, n.x * sgn) - Math.PI / 2);
            ctx.drawImage(beam, -bw / 2, 0, bw, len - H * 0.3);
            ctx.restore();
          }
        }
        // Star-glints flaring and fading.
        for (let i = i0; i <= i1; i += 1) {
          const clock = t * 1.2 + hash(i, 7) * 10;
          const cyc = Math.floor(clock);
          const slot = mod(cyc, Math.round(1.2 * LOOP_S));
          if (hash(i, slot) > 0.06) continue;
          const f = Math.sin((clock - cyc) * Math.PI);
          const r = H * (0.5 + 0.7 * f);
          const o = (hash(i, slot + 3) - 0.5) * H * 1.4;
          const x = P[i].x + M[i].x * o;
          const y = P[i].y + M[i].y * o;
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.6 * f;
          const g = r * 1.6;
          ctx.drawImage(glowSprite('#fff4c8'), x - g / 2, y - g / 2, g, g);
          ctx.beginPath();
          ctx.moveTo(x - r, y);
          ctx.lineTo(x + r, y);
          ctx.moveTo(x, y - r);
          ctx.lineTo(x, y + r);
          stroke('#ffffff', 1.4, 0.9 * f, 'lighter');
        }
        break;
      }
      case 'arcane': {
        for (const k of [1, -1]) {
          trace(bi, a, b, () => k * H * 0.86);
          stroke('#d6ecff', 1.6, 0.9, 'lighter');
          trace(bi, a, b, () => k * H * 0.56);
          stroke('#8fcaff', 0.9, 0.55, 'lighter');
        }
        // The lattice: every other point, so it reads at the same spacing as before.
        tn = 0;
        for (let i = 0; i <= i1; i += 2) {
          const k = (i / 2) % 2 === 0 ? 1 : -1;
          bufX[tn] = P[i].x + M[i].x * k * H * 0.56;
          bufY[tn] = P[i].y + M[i].y * k * H * 0.56;
          tn += 1;
        }
        ctx.beginPath();
        for (let k = 0; k < tn; k += 1) {
          if (k === 0) ctx.moveTo(bufX[k], bufY[k]);
          else ctx.lineTo(bufX[k], bufY[k]);
        }
        stroke('#a9d6ff', 0.9, 0.5, 'lighter');
        ctx.fillStyle = '#e8f4ff';
        ctx.globalAlpha = 0.75;
        for (let k = 0; k < tn; k += 1) ctx.fillRect(bufX[k] - 1.5, bufY[k] - 1.5, 3, 3);
        // Sigils gliding along the centre: exactly round the band once per loop.
        const GAP = 16;
        const lap = N + GAP;
        for (let k = 0; k < Math.ceil(N / GAP) + 1; k += 1) {
          const f = mod(k * GAP + (t * lap) / LOOP_S, lap);
          const s0 = Math.floor(f);
          if (s0 < a || s0 + 1 > b) continue;
          const fr = f - s0;
          const x = P[s0].x + (P[s0 + 1].x - P[s0].x) * fr;
          const y = P[s0].y + (P[s0 + 1].y - P[s0].y) * fr;
          const r = H * 0.42;
          const rot = (k % 2 ? 3 : -2) * W0 * t + k;
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.35;
          ctx.drawImage(glowSprite('#8fcaff'), x - r * 1.5, y - r * 1.5, r * 3, r * 3);
          switch (k % 4) {
            case 0:
              polygon(x, y, r, 6, rot);
              stroke('#e8f4ff', 1.4, 0.9, 'lighter');
              polygon(x, y, r * 0.55, 6, rot + Math.PI / 6);
              stroke('#8fcaff', 1, 0.7, 'lighter');
              break;
            case 1:
              ctx.beginPath();
              ctx.arc(x, y, r, 0, Math.PI * 2);
              stroke('#cfe8ff', 1.2, 0.8, 'lighter');
              polygon(x, y, r, 3, rot);
              stroke('#e8f4ff', 1.4, 0.9, 'lighter');
              break;
            case 2:
              polygon(x, y, r, 4, rot);
              stroke('#e8f4ff', 1.4, 0.9, 'lighter');
              polygon(x, y, r * 0.6, 4, rot + Math.PI / 4);
              stroke('#8fcaff', 1, 0.7, 'lighter');
              break;
            default:
              ctx.beginPath();
              ctx.arc(x, y, r, 0, Math.PI * 2);
              ctx.moveTo(x + r * 0.55, y);
              ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
              ctx.moveTo(x - r, y);
              ctx.lineTo(x + r, y);
              ctx.moveTo(x, y - r);
              ctx.lineTo(x, y + r);
              stroke('#e8f4ff', 1.2, 0.85, 'lighter');
          }
        }
        break;
      }
      case 'chaos': {
        const flick = 0.55 + 0.45 * wander(1, 99 + bi, t, 6);
        for (let f = 0; f < 3; f += 1) {
          const lane = (f - 1) * H * 0.42;
          // Jagged every other point (the same spacing as before), writhing smoothly.
          const jag = (i: number) => wander(Math.floor(i / 2), f * 13 + bi, t + f, 9) - 0.5;
          trace(bi, a, b, (i) => lane + jag(i) * H * 0.75);
          stroke('#ff6fc8', 2.6, 0.75 * flick, 'lighter');
          stroke('#fff0fb', 1, 0.95 * flick, 'lighter');
        }
        for (let i = i0; i <= i1; i += 1) {
          if (i % 2) continue;
          const clock = t * 2.4 + hash(i, 21) * 10;
          const cyc = Math.floor(clock);
          const slot = mod(cyc, Math.round(2.4 * LOOP_S));
          if (hash(i, slot * 3.1 + 5) > 0.07) continue;
          const ph = clock - cyc;
          const env = ph < 0.12 ? ph / 0.12 : Math.pow(1 - (ph - 0.12) / 0.88, 2);
          const sgn = hash(i, slot + 40) < 0.5 ? 1 : -1;
          let x = P[i].x + M[i].x * H * sgn;
          let y = P[i].y + M[i].y * H * sgn;
          ctx.beginPath();
          ctx.moveTo(x, y);
          const steps = 3 + Math.floor(hash(i, slot + 41) * 3);
          for (let k = 0; k < steps; k += 1) {
            x += M[i].x * sgn * H * 0.45 + (hash(i * 3 + k, slot + 42) - 0.5) * H * 0.7;
            y += M[i].y * sgn * H * 0.45 + (hash(i * 3 + k, slot + 43) - 0.5) * H * 0.7;
            ctx.lineTo(x, y);
          }
          stroke('#e07aff', 2.2, 0.8 * env, 'lighter');
          stroke('#ffffff', 0.9, 0.9 * env, 'lighter');
        }
        break;
      }
      case 'corruption': {
        // Molten fissures, each stretch's heat coming and going — drawn
        // stretch by stretch (offline, so no need to batch).
        ctx.lineCap = 'round';
        for (let c = 0; c < 3; c += 1) {
          const off = (i: number) => (Math.sin(i * 0.38 + c * 2.1) * 0.55 + (hash(Math.floor(i / 1.5), c + 11) - 0.5) * 0.35) * H;
          for (let i = i0; i < i1; i += 1) {
            const heat = 0.35 + 0.65 * Math.max(0, Math.sin(8 * W0 * t + i * 0.21 + c * 1.7));
            const o0 = off(i);
            const o1 = off(i + 1);
            ctx.beginPath();
            ctx.moveTo(P[i].x + M[i].x * o0, P[i].y + M[i].y * o0);
            ctx.lineTo(P[i + 1].x + M[i + 1].x * o1, P[i + 1].y + M[i + 1].y * o1);
            stroke('#ff3d1a', 5, 0.18 * heat, 'lighter');
            stroke('#ffb067', 1.5, 0.55 * heat, 'lighter');
          }
        }
        ctx.lineCap = 'butt';
        break;
      }
      case 'primal': {
        const strand = (k: number) => (i: number) => Math.sin(i * 0.18 - 7 * W0 * t + k * 2.094) * H * 0.62;
        const COLORS = ['#7a5530', '#5f9a3f', '#8d6a3c'];
        for (let k = 0; k < 3; k += 1) {
          trace(bi, a, b, strand(k));
          stroke('rgba(10, 20, 8, 0.6)', H * 0.38, 1);
          stroke(COLORS[k], H * 0.26, 0.95);
          stroke('#c9f0a0', 1.2, k === 1 ? 0.6 : 0.2, 'lighter');
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#3e2a16';
        ctx.globalAlpha = 0.95;
        for (let i = i0; i <= i1; i += 1) {
          if (i % 6 !== 0) continue;
          const o = strand((i / 6) % 3)(i);
          const sgn = hash(i, 5) < 0.5 ? 1 : -1;
          const x = P[i].x + M[i].x * o;
          const y = P[i].y + M[i].y * o;
          const tx = M[i].x * sgn;
          const ty = M[i].y * sgn;
          const l = H * 0.34;
          ctx.beginPath();
          ctx.moveTo(x + ty * 3, y - tx * 3);
          ctx.lineTo(x - ty * 3, y + tx * 3);
          ctx.lineTo(x + tx * l, y + ty * l);
          ctx.closePath();
          ctx.fill();
        }
        break;
      }
    }
    drawMist(bi, end, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };

  /** Mask `m`: band `bi` where its depth is above each level of the ramp, stacked and blurred. */
  const drawMask = (m: { c: HTMLCanvasElement; g: CanvasRenderingContext2D }, bi: number, end: number, width: number, blur: number) => {
    const g = blurTmp.g;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, mw, mh);
    g.setTransform(MASK_SCALE, 0, 0, MASK_SCALE, 0, 0);
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 1 / MASK_RAMP.length;
    g.strokeStyle = '#000';
    g.lineWidth = width;
    g.lineCap = 'butt';
    g.lineJoin = 'round';
    const dep = depth[bi];
    const was = ctx;
    ctx = g;
    for (const level of MASK_RAMP) {
      let start = dep[0] > level ? 0 : -1;
      for (let i = 1; i <= Math.ceil(end); i += 1) {
        const above = dep[i] > level;
        if (above === dep[i - 1] > level) continue;
        const cross = Math.min(end, i - 1 + (dep[i - 1] - level) / (dep[i - 1] - dep[i]));
        if (above) start = cross;
        else if (start >= 0) {
          trace(bi, start, cross);
          g.stroke();
          start = -1;
        }
        if (cross >= end) break;
      }
      if (start >= 0 && start < end) {
        trace(bi, start, end);
        g.stroke();
      }
    }
    ctx = was;
    // One blur over the whole mask.
    m.g.setTransform(1, 0, 0, 1, 0, 0);
    m.g.clearRect(0, 0, mw, mh);
    m.g.filter = `blur(${blur}px)`;
    m.g.drawImage(blurTmp.c, 0, 0);
    m.g.filter = 'none';
  };

  // --- particles and mist, spawned from a seeded sequence -------------------
  /** How many of something at `rate`/s are due on loop frame `g`. */
  const due = (rate: number, g: number) => Math.floor((rate * (g + 1)) / fps) - Math.floor((rate * g) / fps);

  const spawn = (f: number) => {
    const g = mod(f, frames);
    const rnd = seeded(Math.floor(hash(g, 3.7) * 4294967295));
    // makeParticle draws on Math.random — point it at the seeded sequence for the moment.
    const real = Math.random;
    Math.random = rnd;
    try {
      BANDS.forEach((band, bi) => {
        const H = band.half * unit;
        const colors = mistColors(band.kind);
        for (let k = due(MIST_RATE, g); k > 0; k -= 1) {
          mists[bi].push({
            i: Math.floor(rnd() * N),
            side: rnd() < 0.5 ? 1 : -1,
            along: (rnd() - 0.5) * 18,
            va: (rnd() - 0.5) * 30,
            out: 0.5 + rnd() * 1.1,
            size: 0.3 + rnd() * 0.34,
            grow: 0.8 + rnd() * 1.4,
            age: 0,
            life: MIST_LIFE[0] + rnd() * (MIST_LIFE[1] - MIST_LIFE[0]),
            color: colors[Math.floor(rnd() * colors.length)],
          });
        }
        for (const m of band.shed) {
          for (let k = due(m.rate, g); k > 0; k -= 1) {
            if (particles.length >= MAX_PARTICLES) continue;
            const i = Math.floor(rnd() * N);
            const p = makeParticle(band.kind, m.shape, w, h, 1.15, false) as Particle & { i: number; bi: number };
            const o = (rnd() - 0.5) * H * 2;
            p.x = pts[bi][i].x + nrm[bi][i].x * o;
            p.y = pts[bi][i].y + nrm[bi][i].y * o;
            p.age = 0;
            p.life = Math.min(p.life, m.shape === 'smoke' ? 3.5 : 2.6);
            p.i = i;
            p.bi = bi;
            particles.push(p);
          }
        }
      });
    } finally {
      Math.random = real;
    }
  };

  const render = (f: number, out: CanvasRenderingContext2D) => {
    const t = f / fps;
    // How far each band has grown in: the intro runs from -INTRO_S to 0.
    const grownAt = (bi: number) => (f >= 0 ? 1 : easeOut((t + INTRO_S - BANDS[bi].delay) / GROW_S));

    // Grain drift: whole tiles per loop, so it wraps seamlessly.
    const drift = new DOMMatrix([1, 0, 0, 1, mod((t * GRAIN_SIZE * 3) / LOOP_S, GRAIN_SIZE), mod((t * GRAIN_SIZE) / LOOP_S, GRAIN_SIZE)]);
    patterns.forEach((p) => p.setTransform(drift));

    BANDS.forEach((_, bi) => layout(bi, t));

    // Age the mist and particles, then add this frame's.
    for (const ms of mists) {
      let live = 0;
      for (const m of ms) {
        m.age += dt;
        m.along += m.va * dt;
        if (m.age < m.life) ms[live++] = m;
      }
      ms.length = live;
    }
    let alive = 0;
    for (const p of particles) {
      p.age += dt;
      // Sway by its own age (not the clock), so its motion repeats with it.
      p.x += (p.vx + Math.sin(p.age * p.sway * 3 + p.phase) * 6 * 1.15) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.age < p.life) particles[alive++] = p;
    }
    particles.length = alive;
    spawn(f);

    // Each band whole on its own layer.
    const shown: { bi: number; end: number; H: number }[] = [];
    BANDS.forEach((band, bi) => {
      const grown = grownAt(bi);
      if (grown <= 0) return;
      const end = Math.max(0.5, grown * N);
      const H = band.half * unit;
      shown.push({ bi, end, H });
      const l = layers[bi];
      l.g.save();
      l.g.setTransform(1, 0, 0, 1, 0, 0);
      l.g.clearRect(0, 0, W, Hpx);
      l.g.restore();
      ctx = l.g;
      drawBand(bi, end, H, t);
    });

    // Behind: every band laid down, then dimmed together.
    const s = scene.g;
    s.save();
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.clearRect(0, 0, W, Hpx);
    for (const { bi } of shown) s.drawImage(layers[bi].c, 0, 0);
    s.globalCompositeOperation = 'source-atop';
    s.fillStyle = `rgba(4, 5, 8, ${BEHIND_DIM})`;
    s.fillRect(0, 0, W, Hpx);
    s.globalCompositeOperation = 'source-over';

    // In front: each band's raised stretches over the rest, with a soft shadow.
    for (const { bi, end, H } of shown) {
      const l = layers[bi];
      drawMask(shades[bi], bi, end, H * 2.3, 2.2);
      drawMask(fronts[bi], bi, end, H * 9, 1.6);
      s.globalAlpha = SHADOW_ALPHA;
      s.drawImage(shades[bi].c, 0, SHADOW_DROP * ss, mw / MASK_SCALE * ss, mh / MASK_SCALE * ss);
      s.globalAlpha = 1;
      l.g.save();
      l.g.setTransform(1, 0, 0, 1, 0, 0);
      l.g.globalCompositeOperation = 'destination-in';
      l.g.drawImage(fronts[bi].c, 0, 0, (mw / MASK_SCALE) * ss, (mh / MASK_SCALE) * ss);
      l.g.restore();
      s.drawImage(l.c, 0, 0);
    }
    s.restore();

    // A flare where each band is still growing in.
    ctx = s;
    s.globalCompositeOperation = 'lighter';
    for (const { bi, end } of shown) {
      if (grownAt(bi) >= 1) continue;
      tn = 0;
      push(bi, Math.min(N, end));
      const g = BANDS[bi].half * unit * 7;
      s.globalAlpha = 0.8;
      s.drawImage(glowSprite(GRAIN[BANDS[bi].kind].light), bufX[0] - g / 2, bufY[0] - g / 2, g, g);
    }

    // Particles: only on what's grown in (during the intro, they appear as the band reaches them).
    for (const p of particles) {
      const grown = grownAt(p.bi);
      if (grown < 1 && p.i >= grown * N) continue;
      drawParticle(s, p, p.age + p.phase);
    }
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'source-over';

    // Onto the backdrop, at the video's size.
    out.save();
    out.setTransform(1, 0, 0, 1, 0, 0);
    out.fillStyle = BACKDROP;
    out.fillRect(0, 0, out.canvas.width, out.canvas.height);
    out.imageSmoothingEnabled = true;
    out.imageSmoothingQuality = 'high';
    out.drawImage(scene.c, 0, 0, out.canvas.width, out.canvas.height);
    out.restore();
  };

  return { frames, render, warmupFrames: Math.round(4 * fps) + introFrames };
}
