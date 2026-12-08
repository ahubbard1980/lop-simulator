import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BoardLayoutContext, DEFAULT_BOARD_LAYOUT, useBoardLayout } from './boardScale';
import { ascendKind, type AscendKind } from './ascendPalette';

// Living borders for the Nexus Lord card, one character per affinity:
//   Primal      — alive: uneven vines of brown stems and green and brown
//                 leaves sway at the corners, each leaf rocking on its stalk;
//                 sap flows round the rim, spores rise and leaves tumble off.
//   Corruption  — smouldering smoke: a smoky haze clings to the frame and
//                 wisps rise straight up the card's sides; under it, small
//                 cracks of red-hot fire flare and fade, glimpsed through the
//                 drifting smoke, some of which glows red from below, with
//                 embers rising; the rim gutters and ichor drips.
//   Chaos       — electric: arcs crackle along a purple-pink border, sparks
//                 spit off it, the glow flickers hot and uneven.
//   Arcane      — a spell inscription: glyph-script flows slowly round the
//                 card; a fine silver thread runs through it like a circuit
//                 trace, jogging at right angles as if searching, and every so often locks into place at a corner,
//                 where the frame's geometry flashes pale blue before it
//                 moves on.
//   Divinity    — radiant: soft shafts of holy light spill from behind the
//                 card, each brightening and receding on its own; a gold
//                 shimmer travels the rim, gold sparkles and dust rise.
//   Prismatic   — a turning rainbow rim.
//
// Loops are long and staggered (each particle gets its own period, layers
// use periods that don't divide each other) so the pattern rarely repeats.
// Everything stays inside a narrow band around the border (--reach in the
// CSS); nothing drifts over the card's art or text or takes pointer events.

type AuraKind = AscendKind;

interface LordAuraProps {
  affinity: string | undefined;
  exhausted?: boolean;
  /** On its ascended side: the same aura, more intense — never bigger. */
  ascended?: boolean;
  children: React.ReactNode;
}

/** How much faster an ascended Lord's aura runs. */
const ASCENDED_RATE = 1.4;

export function LordAura({ affinity, exhausted, ascended, children }: LordAuraProps) {
  const kind = ascendKind(affinity) ?? undefined;
  const ref = useRef<HTMLDivElement>(null);
  // Ascended, everything in the band runs faster (the CSS brightens it and
  // the second front layer below doubles its density) — the band itself,
  // --reach, stays the same width.
  // (Only the aura's own layers — not the Lord card inside it.)
  useLayoutEffect(() => {
    ref.current?.querySelectorAll('.lord-aura-fx').forEach((fx) =>
      fx.getAnimations({ subtree: true }).forEach((a) => {
        a.playbackRate = ascended ? ASCENDED_RATE : 1;
      }),
    );
  }, [ascended, kind]);
  if (!kind) return <>{children}</>;
  return (
    <div ref={ref} className={`lord-aura lord-aura-${kind}${exhausted ? ' lord-aura-exhausted' : ''}${ascended ? ' lord-aura-ascended' : ''}`}>
      <div className="lord-aura-fx lord-aura-back" aria-hidden="true">
        <AuraBack kind={kind} />
      </div>
      {children}
      <div className="lord-aura-fx lord-aura-front" aria-hidden="true">
        <AuraFront kind={kind} />
        {ascended && (
          <div className="lord-aura-surge">
            <AuraFront kind={kind} />
          </div>
        )}
      </div>
    </div>
  );
}

/** The Nexus Lord card's width on the board at scale 1 (CardView's 'lg'). */
const LORD_W = 230;

/**
 * The aura for a Lord shown off the board (the setup screen's hero and its
 * Lord picker): this box is the card, and the aura is scaled to the box's
 * width as the board scales it to the card's (the --bs variable and the
 * board layout's `s`, both of which only exist on the board).
 */
export function LordAuraFit({ affinity, className, children }: { affinity: string | undefined; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [s, setS] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      if (el.offsetWidth) setS(el.offsetWidth / LORD_W);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = useMemo(() => ({ ...DEFAULT_BOARD_LAYOUT, s }), [s]);
  return (
    <div ref={ref} className={`lord-aura-fit${className ? ` ${className}` : ''}`} style={{ '--bs': s } as React.CSSProperties}>
      <BoardLayoutContext.Provider value={layout}>
        <LordAura affinity={affinity}>{children}</LordAura>
      </BoardLayoutContext.Provider>
    </div>
  );
}

// ---------- helpers ----------

type Side = 'top' | 'right' | 'bottom' | 'left';
type Corner = 'tl' | 'tr' | 'bl' | 'br';
const CORNERS: Corner[] = ['tl', 'tr', 'bl', 'br'];

/** A random point on the card's edge, as left/top percentages, plus which side it's on. */
function edgePoint(): { left: number; top: number; side: Side } {
  const t = Math.random();
  const along = Math.random() * 100;
  if (t < 0.22) return { left: along, top: 0, side: 'top' };
  if (t < 0.5) return { left: 100, top: along, side: 'right' };
  if (t < 0.72) return { left: along, top: 100, side: 'bottom' };
  return { left: 0, top: along, side: 'left' };
}

const OUT: Record<Side, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)];

type Vars = React.CSSProperties & Record<`--${string}`, string | number>;

function useParticles<T>(count: number, make: (i: number) => T): T[] {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => Array.from({ length: count }, (_, i) => make(i)), [count]);
}

const useFilterId = (prefix: string) => `${prefix}-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;

/** A rounded rectangle `o` units outside the card, in the 100×140 card space, as a closed path starting top-left. */
function framePath(o: number): string {
  const r = 3 + o;
  const x0 = -o;
  const y0 = -o;
  const x1 = 100 + o;
  const y1 = 140 + o;
  return [
    `M ${x0 + r} ${y0}`,
    `H ${x1 - r}`,
    `A ${r} ${r} 0 0 1 ${x1} ${y0 + r}`,
    `V ${y1 - r}`,
    `A ${r} ${r} 0 0 1 ${x1 - r} ${y1}`,
    `H ${x0 + r}`,
    `A ${r} ${r} 0 0 1 ${x0} ${y1 - r}`,
    `V ${y0 + r}`,
    `A ${r} ${r} 0 0 1 ${x0 + r} ${y0}`,
    'Z',
  ].join(' ');
}

/** A small seeded PRNG (mulberry32), for shapes that must come out the same on every load. */
function seeded(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A circuit-trace route round framePath(o): along each side it runs in
 * straight stretches at one of four lanes either side of the frame line
 * (±amp, ±0.45·amp), stepping between lanes with right-angle jogs, and it
 * rounds every corner on the frame line itself. Seeded, so the route — and
 * the corner positions the CSS lock keyframes are tuned to — never changes.
 */
function circuitPath(o: number, amp: number, seed: number): string {
  const r = 3 + o;
  const h = 100 + 2 * o - 2 * r;
  const v = 140 + 2 * o - 2 * r;
  const q = (Math.PI * r) / 2;
  const L = -o + r;
  const R = 100 + o - r;
  const T = -o + r;
  const B = 140 + o - r;
  // Frame pieces clockwise from framePath's start: [length, point+normal at distance d into the piece].
  const arc = (cx: number, cy: number, a0: number) => (d: number) => {
    const a = a0 + d / r;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.cos(a), Math.sin(a)];
  };
  const pieces: [number, (d: number) => number[]][] = [
    [h, (d) => [L + d, -o, 0, -1]],
    [q, arc(R, T, -Math.PI / 2)],
    [v, (d) => [100 + o, T + d, 1, 0]],
    [q, arc(R, B, 0)],
    [h, (d) => [R - d, 140 + o, 0, 1]],
    [q, arc(L, B, Math.PI / 2)],
    [v, (d) => [-o, B - d, -1, 0]],
    [q, arc(L, T, Math.PI)],
  ];
  const lanes = [-1, -0.45, 0.45, 1];
  const rnd = seeded(seed);
  const pts: string[] = [];
  const put = (p: number[], lane: number) => pts.push(`${(p[0] + p[2] * lane * amp).toFixed(2)} ${(p[1] + p[3] * lane * amp).toFixed(2)}`);
  let lane = 0;
  put(pieces[0][1](0), 0);
  pieces.forEach(([len, at], i) => {
    if (i % 2 === 1) {
      // A corner: back to the frame line, then round it.
      if (lane !== 0) put(at(0), 0);
      lane = 0;
      for (let d = 0.5; d < len; d += 0.5) put(at(d), 0);
      put(at(len), 0);
      return;
    }
    let d = 0;
    while (d < len) {
      let next: number;
      do next = lanes[Math.floor(rnd() * lanes.length)];
      while (next === lane);
      put(at(d), next); // the right-angle jog onto the new lane
      lane = next;
      let end = d + 3.5 + rnd() * 6;
      if (len - end < 3) end = len;
      put(at(end), lane);
      d = end;
    }
  });
  if (lane !== 0) put(pieces[7][1](q), 0);
  return `M ${pts.join(' L ')} Z`;
}

// The arcane thread's route: a circuit trace jogging between the inscription's two rails.
const ARCANE_THREAD = circuitPath(2.4, 1.1, 1729);

// ---------- back layers (behind the card) ----------

function AuraBack({ kind }: { kind: AuraKind }) {
  switch (kind) {
    case 'primal':
      return <div className="aura-glow primal-glow" />;
    case 'corruption':
      return (
        <>
          <div className="aura-glow corruption-gloom" />
          <div className="aura-glow corruption-smoulder" />
          <SmokeBand />
          <RisingSmoke count={18} layer="back" />
          <FireCracks />
        </>
      );
    case 'chaos':
      return <div className="aura-glow chaos-flicker" />;
    case 'arcane':
      return (
        <>
          <div className="aura-glow arcane-glow" />
          {CORNERS.map((c) => (
            <Sigil key={c} corner={c} />
          ))}
        </>
      );
    case 'divinity':
      return (
        <>
          <div className="aura-glow divinity-halo" />
          <SunRays />
        </>
      );
    case 'prismatic':
      return <div className="aura-glow prismatic-glow" />;
  }
}

// ---------- front layers (over the card's border) ----------

function AuraFront({ kind }: { kind: AuraKind }) {
  switch (kind) {
    case 'primal':
      return (
        <>
          <div className="aura-ring primal-sap" />
          {CORNERS.map((c) => (
            <Vine key={c} corner={c} />
          ))}
          <Drifters count={10} className="primal-spore" variants={['', 'primal-spore-tan']} rise />
          <Drifters count={6} className="primal-leaf" variants={['primal-leaf-green', 'primal-leaf-moss', 'primal-leaf-brown', 'primal-leaf-bark']} rise={false} />
        </>
      );
    case 'corruption':
      return (
        <>
          <div className="corruption-rot" />
          <div className="aura-ring corruption-rim" />
          <RisingSmoke count={6} layer="front" />
          <Embers />
          <Drips />
        </>
      );
    case 'chaos':
      return (
        <>
          <div className="aura-ring chaos-rim" />
          <Lightning />
          <Sparks />
        </>
      );
    case 'arcane':
      return (
        <>
          <div className="aura-ring arcane-rim" />
          <Inscription />
        </>
      );
    case 'divinity':
      return (
        <>
          <div className="aura-ring divinity-shimmer" />
          <Drifters count={18} className="divinity-mote" rise />
          <Drifters count={22} className="divinity-dust" rise />
        </>
      );
    case 'prismatic':
      return <div className="aura-ring prismatic-rim" />;
  }
}

/**
 * Particles that start on the border and float a short way off it. They
 * never start on the edge they'd travel across the card from — rising ones
 * skip the bottom edge, falling ones the top. Distances are fractions of
 * --reach (see CSS). `variants` adds one randomly chosen extra class each.
 */
function Drifters({ count, className, rise, variants }: { count: number; className: string; rise: boolean; variants?: string[] }) {
  const items = useParticles(count, () => {
    let p = edgePoint();
    while (p.side === (rise ? 'bottom' : 'top')) p = edgePoint();
    const [ox, oy] = OUT[p.side];
    return {
      p,
      variant: variants ? pick(variants) : '',
      dx: ox * rand(0.35, 0.8) + rand(-0.25, 0.25),
      dy: rise ? -rand(0.9, 1.6) : oy * rand(0.3, 0.7) + rand(0.6, 1),
      rot: rand(-200, 200),
      dur: rand(5, 12),
      delay: -rand(0, 12),
      size: rand(0.7, 1.3),
    };
  });
  return (
    <>
      {items.map(({ p, variant, dx, dy, rot, dur, delay, size }, i) => (
        <span
          key={i}
          className={`aura-drifter ${className}${variant ? ` ${variant}` : ''}`}
          style={
            {
              left: `${p.left}%`,
              top: `${p.top}%`,
              animationDuration: `${dur}s`,
              animationDelay: `${delay}s`,
              '--dx': dx,
              '--dy': dy,
              '--rot': `${rot}deg`,
              '--sz': size,
            } as Vars
          }
        />
      ))}
    </>
  );
}

// ---------- Divinity ----------

/** Shafts of light round the card: broad soft beams, and thin bright ones between them. */
const SUN_BEAMS = 16;
const SUN_SHAFTS = 30;
/** The card's perimeter in the 100×140 card space. */
const PERIMETER = 2 * (100 + 140);

/** The point `t` (0–1) of the way round the card's edge, clockwise from the top-left, in card space. */
function perimeterPoint(t: number): [number, number] {
  let d = (((t % 1) + 1) % 1) * PERIMETER;
  if (d < 100) return [d, 0];
  d -= 100;
  if (d < 140) return [100, d];
  d -= 140;
  if (d < 100) return [100 - d, 140];
  return [0, 140 - (d - 100)];
}

/**
 * Holy light spilling from behind the card: shafts that start under its
 * edge and fan out from its centre — square off the middle of each side,
 * diagonal at the corners, like a sunburst seen past it. Spaced round the
 * edge with some jitter, each with its own width, length and strength, and
 * each slowly lengthening, brightening, swaying and receding on its own
 * clock, so the light never looks stamped or in step.
 */
function SunRays() {
  const make = (count: number, kind: 'beam' | 'shaft', offset: number) => (i: number) => {
    const t = (i + offset + rand(-0.3, 0.3)) / count;
    const [x, y] = perimeterPoint(t);
    // Out from the card's centre (card space is to scale: 100 wide, 140 tall).
    const angle = (Math.atan2(y - 70, x - 50) * 180) / Math.PI + 90;
    const beam = kind === 'beam';
    const dur = beam ? rand(7, 13) : rand(4.5, 9);
    return {
      kind,
      left: x,
      top: (y / 140) * 100,
      angle,
      w: beam ? rand(1.1, 1.9) : rand(0.28, 0.5),
      len: beam ? rand(1.45, 2.05) : rand(1.2, 1.85),
      peak: beam ? rand(0.52, 0.74) : rand(0.68, 0.86),
      sway: rand(-2.5, 2.5),
      dur,
      delay: -rand(0, dur),
    };
  };
  const beams = useParticles(SUN_BEAMS, make(SUN_BEAMS, 'beam', 0));
  const shafts = useParticles(SUN_SHAFTS, make(SUN_SHAFTS, 'shaft', 0.5));
  return (
    <>
      {[...beams, ...shafts].map((r, i) => (
        <span
          key={i}
          className={`divinity-ray divinity-ray-${r.kind}`}
          style={
            {
              left: `${r.left}%`,
              top: `${r.top}%`,
              animationDuration: `${r.dur.toFixed(2)}s`,
              animationDelay: `${r.delay.toFixed(2)}s`,
              '--ang': `${r.angle.toFixed(1)}deg`,
              '--w': r.w.toFixed(2),
              '--len': r.len.toFixed(2),
              '--peak': r.peak.toFixed(2),
              '--sway': `${r.sway.toFixed(2)}deg`,
            } as Vars
          }
        />
      ))}
    </>
  );
}

// ---------- Primal ----------

const LEAF_FILLS = ['#3fa65e', '#4f9a3c', '#6b8f3a', '#7a5a32', '#93703f'];
// A leaf on its short stalk, pointing along +x from where it joins the stem
// (0,0): round at the base, widest a third of the way out, drawn to a point.
// The shade is its lower half, from the midrib down, a touch darker.
const LEAF_BLADE = 'M0.9 0 C 2.3 -3.6, 7.1 -4.2, 11.3 0 C 7.3 3.7, 2.6 3.4, 0.9 0 Z';
const LEAF_SHADE = 'M0.9 0 Q 6.3 -0.45, 11.3 0 C 7.3 3.7, 2.6 3.4, 0.9 0 Z';

type Pt = [number, number];
type Seg = [Pt, Pt, Pt, Pt];

/** A smooth curve through the points (Catmull-Rom), as cubic Bézier segments. */
function smoothThrough(pts: Pt[]): Seg[] {
  const segs: Seg[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    segs.push([
      p1,
      [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6],
      [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6],
      p2,
    ]);
  }
  return segs;
}

const n1 = (n: number) => n.toFixed(1);
function pathOf(segs: Seg[]): string {
  const [x0, y0] = segs[0][0];
  return `M${n1(x0)} ${n1(y0)}${segs.map(([, a, b, c]) => ` C${n1(a[0])} ${n1(a[1])}, ${n1(b[0])} ${n1(b[1])}, ${n1(c[0])} ${n1(c[1])}`).join('')}`;
}

/** A point on a segment, and its heading in degrees. */
function onSeg([p0, p1, p2, p3]: Seg, t: number): { x: number; y: number; heading: number } {
  const u = 1 - t;
  const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
  const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
  const dx = 3 * u * u * (p1[0] - p0[0]) + 6 * u * t * (p2[0] - p1[0]) + 3 * t * t * (p3[0] - p2[0]);
  const dy = 3 * u * u * (p1[1] - p0[1]) + 6 * u * t * (p2[1] - p1[1]) + 3 * t * t * (p3[1] - p2[1]);
  return { x, y, heading: (Math.atan2(dy, dx) * 180) / Math.PI };
}

/**
 * Points of a spiral starting at (a, o) heading `h` (radians), turning toward
 * +o (away from the card) through `sweep` while its radius tightens from `r`
 * to `r * tight` — in the branch's own frame (a along the edge, o outward).
 */
function curlFrom(a: number, o: number, h: number, r: number, sweep: number, tight: number): Pt[] {
  const cx = a + r * Math.cos(h + Math.PI / 2);
  const co = o + r * Math.sin(h + Math.PI / 2);
  const steps = Math.ceil(sweep / (Math.PI / 6));
  return Array.from({ length: steps }, (_, i) => {
    const f = (i + 1) / steps;
    const phi = h - Math.PI / 2 + sweep * f;
    const rr = r * (1 - (1 - tight) * f);
    return [cx + rr * Math.cos(phi), co + rr * Math.sin(phi)] as Pt;
  });
}

interface Branch {
  d: string;
  /** The stretch along the card's edge, where leaves grow. */
  straight: Seg[];
  /** A small tendril sprouting off it, on some branches. */
  sprig: string | null;
  width: number;
}

/**
 * One branch from the corner along an edge: its own length, waviness and
 * curl (size, tightness, how far round it turns), sometimes with a little
 * tendril sprouting off it. Built in its own frame — `a` along the edge from
 * the corner, `o` out from the card — and placed by `place`.
 */
function makeBranch(place: (a: number, o: number) => Pt): Branch {
  const len = rand(20, 36);
  const bends = 2 + Math.floor(Math.random() * 3);
  const amp = rand(0.5, 2);
  const along: Pt[] = [[0, 0]];
  for (let k = 1; k <= bends; k++) {
    // Waving either side of the edge, drifting a little outward — never far over the card.
    const o = Math.max(-0.6, (k % 2 ? 1 : -1) * amp * rand(0.5, 1) + rand(0, 1));
    along.push([(len * k) / bends, o]);
  }
  const [ea, eo] = along[along.length - 1];
  const [pa, po] = along[along.length - 2];
  const curl = curlFrom(ea, eo, Math.atan2(eo - po, ea - pa), rand(2.5, 5.5), rand(240, 430) * (Math.PI / 180), rand(0.22, 0.5));
  const segs = smoothThrough([...along, ...curl].map(([a, o]) => place(a, o)));

  let sprig: string | null = null;
  if (Math.random() < 0.5) {
    // Off the stem partway along, angled out, ending in a small curl of its own.
    const k = 1 + Math.floor(Math.random() * (bends - 1));
    const [sa, so] = along[k];
    const h = rand(30, 60) * (Math.PI / 180);
    const reach = rand(2.5, 4.5);
    const tip: Pt = [sa + reach * Math.cos(h), so + reach * Math.sin(h)];
    const pts: Pt[] = [[sa, so], tip, ...curlFrom(tip[0], tip[1], h, rand(1.2, 2.2), rand(200, 330) * (Math.PI / 180), 0.4)];
    sprig = pathOf(smoothThrough(pts.map(([a, o]) => place(a, o))));
  }
  return { d: pathOf(segs), straight: segs.slice(0, bends), sprig, width: rand(1.05, 1.55) };
}

/**
 * A tendril hugging one corner's two edges, curling outward. Every corner
 * grows its own: each branch is generated (makeBranch), so no two match, and
 * each vine has its own size, sway timing, and a few leaves sized and
 * coloured at random. The leaves grow on the stems the way a creeper's do —
 * based on the stem, pointing on along the edge, alternately angled out
 * from the card and lying along the stem — so they hug the border rather
 * than sticking straight out from it. Drawn for the top-left corner and
 * mirrored for the others.
 */
function Vine({ corner }: { corner: Corner }) {
  const v = useMemo(() => {
    // Down the side edge (outward is -x), and across the top (outward is -y).
    const down = makeBranch((a, o) => [10 - o, 10 + a]);
    const across = makeBranch((a, o) => [10 + a, 10 - o]);
    const count = 2 + Math.floor(Math.random() * 3);
    const first = Math.random() < 0.5 ? 0 : 1;
    // Which stem each leaf grows on, alternating, and how many share each.
    const stems = Array.from({ length: count }, (_, i) => (i + first) % 2);
    const perStem = [stems.filter((s) => s === 0).length, stems.filter((s) => s === 1).length];
    const seen = [0, 0];
    const leaves = stems.map((stem) => {
      const k = seen[stem]++;
      // Spread along the straight stretch, clear of the corner bud.
      const straight = (stem === 0 ? down : across).straight;
      const u = (0.25 + ((k + rand(0.1, 0.7)) / perStem[stem]) * 0.65) * straight.length;
      const seg = Math.min(Math.floor(u), straight.length - 1);
      const p = onSeg(straight[seg], u - seg);
      // Away from the card is clockwise of the heading on the side stem
      // (heading down), anticlockwise on the top one (heading right).
      const outSign = stem === 0 ? 1 : -1;
      const outward = (k + stem) % 2 === 0;
      // The rest lie along the stem, only just turned in toward the card.
      const tilt = outward ? outSign * rand(22, 48) : -outSign * rand(0, 10);
      return {
        x: p.x,
        y: p.y,
        r: p.heading + tilt,
        s: rand(0.45, 0.78),
        fill: pick(LEAF_FILLS),
        flutter: rand(2.6, 4.6),
        phase: Math.random(),
      };
    });
    return {
      down,
      across,
      size: rand(0.85, 1.12),
      sway: rand(6.5, 11),
      delay: -rand(0, 11),
      leaves,
    };
  }, []);
  return (
    <div className={`primal-vine primal-vine-${corner}`} style={{ '--vs': v.size } as Vars}>
      <svg viewBox="0 0 70 70" style={{ animationDuration: `${v.sway}s`, animationDelay: `${v.delay}s` }}>
        {[v.down, v.across].map((b, i) => (
          <g key={i}>
            <path className="vine-stem" d={b.d} pathLength={90} style={{ strokeWidth: b.width }} />
            {b.sprig && <path className="vine-stem vine-sprig" d={b.sprig} pathLength={90} style={{ strokeWidth: b.width * 0.6 }} />}
          </g>
        ))}
        {v.leaves.map((l, i) => (
          <g key={i} transform={`translate(${l.x.toFixed(1)} ${l.y.toFixed(1)}) rotate(${l.r.toFixed(0)}) scale(${l.s.toFixed(2)})`}>
            <g
              className="vine-leaf"
              style={{ '--in': `${0.9 + i * 0.15}s`, '--fl': `${l.flutter.toFixed(2)}s`, '--fd': `${(-l.flutter * l.phase).toFixed(2)}s` } as Vars}
            >
              <path className="vine-petiole" d="M0 0 L 1.2 0" />
              <path className="vine-leaf-blade" style={{ fill: l.fill }} d={LEAF_BLADE} />
              <path className="vine-leaf-shade" d={LEAF_SHADE} />
              <path className="vine-leaf-vein" d="M1.5 0 Q 6.3 -0.45, 10.7 0" />
            </g>
          </g>
        ))}
        <circle className="vine-bud" cx="10" cy="10" r="2.2" />
      </svg>
    </div>
  );
}

// ---------- Corruption ----------

/**
 * An SVG turbulence filter that frays whatever it's applied to into smoky
 * wisps, its noise slowly re-forming (over a long, uneven cycle) so the
 * edges keep curling. Values are in the card's own pixels, so they follow
 * the board scale.
 */
function SmokeFilter({ id, seed, displace, blur }: { id: string; seed: number; displace: number; blur: number }) {
  const { s: scale } = useBoardLayout();
  const f = (a: number, b: number) => `${(a / scale).toFixed(4)} ${(b / scale).toFixed(4)}`;
  const values = [f(0.05, 0.035), f(0.062, 0.042), f(0.054, 0.05), f(0.068, 0.038), f(0.05, 0.035)].join(';');
  return (
    <svg className="smoke-defs" width="0" height="0" aria-hidden="true">
      <filter id={id} x="-40%" y="-40%" width="180%" height="180%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency={f(0.05, 0.035)} numOctaves={2} seed={seed} result="noise">
          <animate attributeName="baseFrequency" dur={`${23 + (seed % 9)}s`} values={values} repeatCount="indefinite" />
        </feTurbulence>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale={displace * scale} xChannelSelector="R" yChannelSelector="G" />
        <feGaussianBlur stdDeviation={blur * scale} />
      </filter>
    </svg>
  );
}

/**
 * A thin haze clinging to the frame: a masked ring of patchy density, frayed
 * by the filter. The filter sits on a wrapper so it acts on the
 * already-masked ring — a mask on the same element would be applied after
 * the filter and cut the wisps back off.
 */
function SmokeBand() {
  const id = useFilterId('lop-haze');
  return (
    <div className="smoke-band" style={{ filter: `url(#${id})` }}>
      <SmokeFilter id={id} seed={7} displace={14} blur={2} />
      <div className="smoke-band-ring" />
    </div>
  );
}

/**
 * Smoke rising straight up the card's sides (and briefly off its top),
 * hugging the frame. Side puffs start no higher than a fifth of the way down
 * so they've faded before they could climb past the card's top. Some puffs
 * are near-black and some smoulder dull red from within.
 */
function RisingSmoke({ count, layer }: { count: number; layer: 'back' | 'front' }) {
  const id = useFilterId(`lop-smoke-${layer}`);
  const puffs = useParticles(count, () => {
    const r = Math.random();
    const side = r < 0.42 ? 'left' : r < 0.84 ? 'right' : 'top';
    const tone = Math.random();
    return {
      left: side === 'left' ? rand(-1.5, 1.5) : side === 'right' ? rand(98.5, 101.5) : rand(10, 90),
      top: side === 'top' ? rand(0, 2) : rand(22, 100),
      rise: side === 'top' ? rand(0.9, 1.5) : rand(2.6, 4.2),
      sway: rand(-0.4, 0.4),
      dur: rand(5.5, 11),
      delay: -rand(0, 11),
      w: rand(0.85, 1.35),
      tone: tone < 0.3 ? ' smoke-puff-ember' : tone < 0.55 ? ' smoke-puff-dark' : '',
    };
  });
  return (
    <div className={`smoke-rise smoke-rise-${layer}`} style={{ filter: `url(#${id})` }}>
      <SmokeFilter id={id} seed={layer === 'back' ? 11 : 23} displace={10} blur={1.4} />
      {puffs.map((p, i) => (
        <span
          key={i}
          className={`smoke-puff${p.tone}`}
          style={
            {
              left: `${p.left}%`,
              top: `${p.top}%`,
              animationDuration: `${p.dur}s`,
              animationDelay: `${p.delay}s`,
              '--rise': p.rise,
              '--sway': p.sway,
              '--w': p.w,
            } as Vars
          }
        />
      ))}
    </div>
  );
}

/**
 * Small cracks of red-hot fire just outside the border, under the smoke: each
 * a short jagged fissure running along the edge (some forking outward), a
 * molten core in a red glow, with a wider red bloom of heat lighting the
 * smoke round it. They flare, die back and flare again on their own long
 * cycles, and they move the way fire does: a slowly re-forming turbulence
 * (FireFilter) makes the lines waver and lick, each crack creeps along its
 * fissure and recedes, and the whole crack lifts and settles. They sit over the haze and the denser back smoke (under
 * it they'd be lost) but behind the card, so only the thin front wisps
 * drift across them, veiling and revealing them as they pass.
 */
/**
 * How much slower the fire cracks move than they were first tuned — every one
 * of their cycles (flare, flicker, creep, grow, and the waver) stretches by this.
 */
const FIRE_SLOW = 2.2;

/**
 * Fire's waver: a finer, quicker cousin of SmokeFilter that bends the crack
 * lines into licking, shifting tongues without fraying them into smoke.
 */
function FireFilter({ id }: { id: string }) {
  const { s: scale } = useBoardLayout();
  const f = (a: number, b: number) => `${(a / scale).toFixed(4)} ${(b / scale).toFixed(4)}`;
  const values = [f(0.09, 0.16), f(0.12, 0.2), f(0.1, 0.13), f(0.13, 0.18), f(0.09, 0.16)].join(';');
  return (
    <svg className="smoke-defs" width="0" height="0" aria-hidden="true">
      <filter id={id} x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency={f(0.09, 0.16)} numOctaves={2} seed={5} result="noise">
          <animate attributeName="baseFrequency" dur={`${(14.3 * FIRE_SLOW).toFixed(1)}s`} values={values} repeatCount="indefinite" />
        </feTurbulence>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale={3.2 * scale} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}

function FireCracks() {
  const id = useFilterId('lop-fire');
  const cracks = useParticles(10, () => {
    const side = pick(['top', 'right', 'right', 'bottom', 'left', 'left'] as const);
    const span = side === 'top' || side === 'bottom' ? 100 : 140;
    let along = rand(9, span - 9);
    let out = rand(0.5, 2.2);
    const dir = Math.random() < 0.5 ? 1 : -1;
    const pts: [number, number][] = [[along, out]];
    const steps = 3 + Math.floor(Math.random() * 4);
    for (let k = 0; k < steps; k++) {
      along += dir * rand(1.1, 2.4);
      out = Math.min(3, Math.max(0.2, out + rand(-0.9, 0.9)));
      pts.push([along, out]);
    }
    // Sometimes a short fork off the middle, angling outward.
    const fork: [number, number][] = [];
    if (Math.random() < 0.55) {
      let [fa, fo] = pts[1 + Math.floor(Math.random() * (pts.length - 2))];
      fork.push([fa, fo]);
      for (let k = 0; k < 2; k++) {
        fa += dir * rand(0.4, 1.2);
        fo = Math.min(3.4, fo + rand(0.5, 1));
        fork.push([fa, fo]);
      }
    }
    const toXY = ([al, o]: [number, number]) =>
      side === 'top' ? [al, -o] : side === 'right' ? [100 + o, al] : side === 'bottom' ? [al, 140 + o] : [-o, al];
    const line = (p: [number, number][]) => p.map((q, k) => `${k ? 'L' : 'M'} ${toXY(q).map((n) => n.toFixed(2)).join(' ')}`).join(' ');
    const [ox, oy] = OUT[side];
    const creep = rand(15, 26) * FIRE_SLOW;
    const grow = rand(7.5, 13.5) * FIRE_SLOW;
    const dur = rand(10.5, 20) * FIRE_SLOW;
    return {
      d: line(pts) + (fork.length ? ' ' + line(fork) : ''),
      dur,
      // Anywhere in its cycle to begin with, so they don't all flare together.
      delay: -rand(0, dur),
      flicker: rand(1.5, 2.7) * FIRE_SLOW,
      creep,
      creepDelay: -rand(0, creep),
      grow,
      growDelay: -rand(0, grow),
      vars: { '--ox': ox, '--oy': oy, '--sx': rand(-1, 1).toFixed(2), '--g': Math.random() < 0.5 ? 1 : -1 },
    };
  });
  return (
    <div className="fire-cracks-wrap" style={{ filter: `url(#${id})` }}>
      <FireFilter id={id} />
      <svg className="fire-cracks" viewBox="0 0 100 140" preserveAspectRatio="none" aria-hidden="true">
        {cracks.map((c, i) => (
          <g
            key={i}
            className="fire-crack"
            style={
              {
                ...c.vars,
                animationDuration: `${c.dur}s, ${c.flicker.toFixed(2)}s, ${c.creep.toFixed(2)}s`,
                animationDelay: `${c.delay}s, ${c.delay}s, ${c.creepDelay.toFixed(2)}s`,
                '--grow-dur': `${c.grow.toFixed(2)}s`,
                '--grow-delay': `${c.growDelay.toFixed(2)}s`,
              } as Vars
            }
          >
            <path className="fire-crack-heat" d={c.d} pathLength={100} />
            <path className="fire-crack-glow" d={c.d} pathLength={100} />
            <path className="fire-crack-core" d={c.d} pathLength={100} />
            <path className="fire-crack-hot" d={c.d} pathLength={100} />
          </g>
        ))}
      </svg>
    </div>
  );
}

/** Embers in the smoke: tiny red-orange points that glow, gutter and drift slowly up the sides. */
function Embers() {
  const embers = useParticles(9, () => {
    const left = Math.random() < 0.5;
    return {
      left: left ? rand(-1.5, 1) : rand(99, 101.5),
      top: rand(30, 100),
      rise: rand(1.5, 3.2),
      sway: rand(-0.4, 0.4),
      dur: rand(6, 13),
      delay: -rand(0, 13),
      size: rand(0.7, 1.3),
    };
  });
  return (
    <>
      {embers.map((e, i) => (
        <span
          key={i}
          className="corruption-ember"
          style={
            {
              left: `${e.left}%`,
              top: `${e.top}%`,
              animationDuration: `${e.dur}s, ${(e.dur * 0.37).toFixed(2)}s`,
              animationDelay: `${e.delay}s, ${e.delay}s`,
              '--rise': e.rise,
              '--sway': e.sway,
              '--sz': e.size,
            } as Vars
          }
        />
      ))}
    </>
  );
}

function Drips() {
  const drips = useParticles(3, (i) => ({ left: 18 + i * 30 + rand(-8, 8), dur: rand(4.5, 9.5), delay: -rand(0, 9.5) }));
  return (
    <>
      {drips.map((d, i) => (
        <span key={i} className="corruption-drip" style={{ left: `${d.left}%`, animationDuration: `${d.dur}s`, animationDelay: `${d.delay}s` }} />
      ))}
    </>
  );
}

// ---------- Chaos ----------

// The border as a 100×140 loop (the card's ratio), walked clockwise from the top-left corner.
const PERIM = 480;
function perimeterAt(t: number): { x: number; y: number; nx: number; ny: number } {
  const u = ((t % PERIM) + PERIM) % PERIM;
  if (u < 100) return { x: u, y: 0, nx: 0, ny: -1 };
  if (u < 240) return { x: 100, y: u - 100, nx: 1, ny: 0 };
  if (u < 340) return { x: 100 - (u - 240), y: 140, nx: 0, ny: 1 };
  return { x: 0, y: 140 - (u - 340), nx: -1, ny: 0 };
}

/** Jagged bolts that run along stretches of the border and flash on and off at staggered, uneven intervals. */
function Lightning() {
  const arcs = useParticles(13, () => {
    const start = rand(0, PERIM);
    const len = rand(22, 48);
    const pts: string[] = [];
    for (let d = 0; d <= len; d += 4) {
      const p = perimeterAt(start + d);
      const j = d === 0 || d + 4 > len ? 0 : rand(-1.5, 4);
      pts.push(`${(p.x + p.nx * j).toFixed(1)},${(p.y + p.ny * j).toFixed(1)}`);
    }
    return { pts: pts.join(' '), dur: rand(2.2, 6.4), delay: -rand(0, 6.4) };
  });
  return (
    <svg className="chaos-lightning" viewBox="0 0 100 140" preserveAspectRatio="none">
      {arcs.map((a, i) => (
        <g key={i} className="chaos-arc" style={{ animationDuration: `${a.dur}s`, animationDelay: `${a.delay}s` }}>
          <polyline className="chaos-arc-glow" points={a.pts} />
          <polyline className="chaos-arc-core" points={a.pts} />
        </g>
      ))}
    </svg>
  );
}

function Sparks() {
  const sparks = useParticles(7, () => {
    const p = edgePoint();
    const [ox, oy] = OUT[p.side];
    const dx = ox * rand(0.6, 1.1) + rand(-0.3, 0.3);
    const dy = oy * rand(0.6, 1.1) + rand(-0.3, 0.3);
    return {
      p,
      angle: (Math.atan2(dy, dx) * 180) / Math.PI,
      dur: rand(2, 5.5),
      delay: -rand(0, 5.5),
    };
  });
  return (
    <>
      {sparks.map(({ p, angle, dur, delay }, i) => (
        <span
          key={i}
          className="chaos-spark"
          style={
            {
              left: `${p.left}%`,
              top: `${p.top}%`,
              animationDuration: `${dur}s`,
              animationDelay: `${delay}s`,
              '--ang': `${angle}deg`,
            } as Vars
          }
        />
      ))}
    </>
  );
}

// ---------- Arcane ----------

/**
 * A spell written round the card: two fine rails just outside the border
 * with a band of glyph-like script between them that flows slowly round.
 * A fine silver thread runs through the script like a circuit trace,
 * jogging at right angles between the rails as if searching for the right
 * connection — drifting, overshooting,
 * doubling back — and three times in its (long) cycle locks onto a corner,
 * where the frame's geometry flashes pale blue before it moves on. The
 * thread is four strokes on one route sharing one animation, their dashes
 * nested so it tapers from a bright point to a faint tail. The tracer, the frame flash and the corner
 * sigils' flashes share one cycle (see the arcane-* keyframes in the CSS),
 * so they stay in step.
 */
function Inscription() {
  const rail = framePath(2.4);
  // Small diamonds at the four corners and the middle of each side.
  const marks: [number, number][] = [
    [-2.4, -2.4],
    [102.4, -2.4],
    [102.4, 142.4],
    [-2.4, 142.4],
    [50, -2.4],
    [102.4, 70],
    [50, 142.4],
    [-2.4, 70],
  ];
  return (
    <svg className="arcane-inscription" viewBox="0 0 100 140" preserveAspectRatio="none">
      <path className="arcane-rail" d={framePath(1)} />
      <path className="arcane-rail" d={framePath(3.8)} />
      <path className="arcane-script" d={rail} pathLength={1000} />
      <path className="arcane-script arcane-script-fine" d={rail} pathLength={1000} />
      <g className="arcane-lock">
        <path d={framePath(1)} />
        <path d={framePath(3.8)} />
        {marks.map(([x, y], i) => (
          <path key={i} d={`M ${x} ${y - 2.2} L ${x + 1.6} ${y} L ${x} ${y + 2.2} L ${x - 1.6} ${y} Z`} />
        ))}
      </g>
      <g className="arcane-thread">
        <path className="arcane-thread-tail" d={ARCANE_THREAD} pathLength={1000} />
        <path className="arcane-thread-body" d={ARCANE_THREAD} pathLength={1000} />
        <path className="arcane-thread-neck" d={ARCANE_THREAD} pathLength={1000} />
        <path className="arcane-thread-head" d={ARCANE_THREAD} pathLength={1000} />
      </g>
    </svg>
  );
}

/** A small turning magic circle centered on one corner, mostly tucked behind the card. */
function Sigil({ corner }: { corner: Corner }) {
  return (
    <svg className={`arcane-sigil arcane-sigil-${corner}`} viewBox="-20 -20 40 40">
      <g className="sigil-outer">
        <circle r="18" className="sigil-line" />
        <circle r="15.5" className="sigil-line sigil-dashed" />
        {Array.from({ length: 8 }, (_, i) => (
          <line key={i} className="sigil-line" x1="0" y1="-18" x2="0" y2="-15.5" transform={`rotate(${i * 45})`} />
        ))}
      </g>
      <g className="sigil-inner">
        <polygon className="sigil-line" points="0,-12 10.4,6 -10.4,6" />
        <polygon className="sigil-line" points="0,12 10.4,-6 -10.4,-6" />
        <circle r="5" className="sigil-line" />
      </g>
      <circle r="18" className="sigil-flash" />
    </svg>
  );
}
