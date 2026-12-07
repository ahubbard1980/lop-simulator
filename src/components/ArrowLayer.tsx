import { useLayoutEffect, useMemo, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';

// Where an arrow visually starts/ends on a card: bottom-center (right where
// the arrow-button handle sits) for the source, dead-center for the target
// — reads as "pointing into" the target rather than just grazing its edge.
function sourcePoint(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.bottom - 6 };
}
function targetPoint(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// How much an arrow bows away from a straight line, as a fraction of its
// own length (capped so a long cross-board arrow doesn't balloon out).
// Offsetting the midpoint perpendicular to the line — always rotated the
// same way relative to travel direction — gives every arrow a consistent
// arc instead of a straight line, closer to a hand-drawn "pointing at"
// gesture. A quadratic Bezier through that one control point is the
// simplest curve that still has a well-defined end tangent for the
// arrowhead to orient against.
const CURVE_RATIO = 0.22;
const CURVE_MAX = 90;

/** Arrowhead length and half-width, px. */
const HEAD_LEN = 17;
const HEAD_HALF_W = 8.5;
/** The body's half-width at its tail and where it meets the head, px. */
const TAIL_HALF_W = 0.6;
const NECK_HALF_W = 2.6;

type Pt = { x: number; y: number };

interface ArrowGeometry {
  /** The centre line, tail to the head's base — the flowing light and hit target ride this. */
  spine: string;
  /** The tapered body as a filled outline. */
  body: string;
  head: string;
  from: Pt;
  to: Pt;
}

/**
 * The arrow as shapes: a quadratic curve bowed to one side, drawn as a
 * ribbon that swells from a fine tail to the neck (so it reads as thrown
 * from the source and driving into the target), capped with a notched
 * arrowhead aligned to the curve's end tangent.
 */
function arrowGeometry(from: Pt, to: Pt): ArrowGeometry {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;
  const bow = Math.min(dist * CURVE_RATIO, CURVE_MAX);
  const c = { x: (from.x + to.x) / 2 + (-dy / dist) * bow, y: (from.y + to.y) / 2 + (dx / dist) * bow };
  const at = (t: number): Pt => ({
    x: (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * c.x + t * t * to.x,
    y: (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * c.y + t * t * to.y,
  });

  // Sample the curve and walk back HEAD_LEN from the tip to find the neck.
  const N = 48;
  const pts = Array.from({ length: N + 1 }, (_, i) => at(i / N));
  const lens = [0];
  for (let i = 1; i <= N; i++) lens.push(lens[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = lens[N];
  const neckLen = Math.max(total * 0.35, total - HEAD_LEN);
  let k = N;
  while (k > 0 && lens[k] > neckLen) k--;
  const body = pts.slice(0, k + 1);
  const neck = body[body.length - 1];

  // Ribbon outline: offset each sample along its normal by the tapered width.
  const left: string[] = [];
  const right: string[] = [];
  body.forEach((p, i) => {
    const a = body[Math.max(0, i - 1)];
    const b = body[Math.min(body.length - 1, i + 1)];
    const tl = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / tl;
    const ny = (b.x - a.x) / tl;
    const u = lens[i] / (neckLen || 1);
    const w = TAIL_HALF_W + (NECK_HALF_W - TAIL_HALF_W) * u * u;
    left.push(`${(p.x + nx * w).toFixed(1)} ${(p.y + ny * w).toFixed(1)}`);
    right.push(`${(p.x - nx * w).toFixed(1)} ${(p.y - ny * w).toFixed(1)}`);
  });
  const bodyD = `M ${left.join(' L ')} L ${right.reverse().join(' L ')} Z`;

  // Head: tip on the target, wings either side of the neck, notched base.
  const hx = to.x - neck.x;
  const hy = to.y - neck.y;
  const hl = Math.hypot(hx, hy) || 1;
  const ux = hx / hl;
  const uy = hy / hl;
  const nx = -uy;
  const ny = ux;
  const baseX = to.x - ux * HEAD_LEN;
  const baseY = to.y - uy * HEAD_LEN;
  const notchX = to.x - ux * HEAD_LEN * 0.68;
  const notchY = to.y - uy * HEAD_LEN * 0.68;
  const f = (n: number) => n.toFixed(1);
  const head = [
    `M ${f(to.x)} ${f(to.y)}`,
    `L ${f(baseX + nx * HEAD_HALF_W)} ${f(baseY + ny * HEAD_HALF_W)}`,
    `L ${f(notchX)} ${f(notchY)}`,
    `L ${f(baseX - nx * HEAD_HALF_W)} ${f(baseY - ny * HEAD_HALF_W)}`,
    'Z',
  ].join(' ');

  return { spine: `M ${body.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')}`, body: bodyD, head, from, to };
}

/** One arrow's drawing: glow, tapered body, travelling light, head, source anchor and (if placed) a target reticle. */
function ArrowShape({ g, gradId, draft = false }: { g: ArrowGeometry; gradId: string; draft?: boolean }) {
  return (
    <>
      <defs>
        <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1={g.from.x} y1={g.from.y} x2={g.to.x} y2={g.to.y}>
          <stop offset="0" stopColor="#e8c977" stopOpacity="0.35" />
          <stop offset="0.6" stopColor="#e8c977" stopOpacity="0.9" />
          <stop offset="1" stopColor="#fff1c4" />
        </linearGradient>
      </defs>
      <path d={g.spine} className="arrow-glow" />
      <path d={g.body} className="arrow-body" fill={`url(#${gradId})`} />
      <path d={g.spine} className={`arrow-flow${draft ? ' arrow-flow-draft' : ''}`} />
      <path d={g.head} className="arrow-head" />
      <circle cx={g.from.x} cy={g.from.y} r={3.2} className="arrow-anchor" />
      {!draft && (
        <g className="arrow-reticle" transform={`translate(${g.to.x.toFixed(1)} ${g.to.y.toFixed(1)})`}>
          <circle r={15} className="arrow-reticle-ring" />
          <circle r={15} className="arrow-reticle-pulse" />
        </g>
      )}
    </>
  );
}

// Renders every persisted targeting/blocking arrow (see reducer.ts's
// CREATE_ARROW/REMOVE_ARROW) plus the live in-progress one while a player is
// mid-drag from a card's arrow handle (see DraggableCard/CardView's
// arrowButton + Board.tsx's pointermove/pointerup wiring below). A fixed,
// full-viewport SVG overlay rather than per-zone elements, since an arrow
// routinely spans across the two players' halves.
export function ArrowLayer() {
  const state = useGameStore((s) => s.state);
  const dispatch = useGameStore((s) => s.dispatch);
  const activeViewer = useUIStore((s) => s.activeViewer);
  const arrowDraft = useUIStore((s) => s.arrowDraft);
  const arrows = useMemo(() => (state ? Object.values(state.arrows) : []), [state]);

  const neededIds = useMemo(() => {
    const ids = new Set<string>();
    arrows.forEach((a) => {
      ids.add(a.fromCardId);
      ids.add(a.toCardId);
    });
    if (arrowDraft) ids.add(arrowDraft.fromCardId);
    return ids;
  }, [arrows, arrowDraft]);

  // Card positions live in the DOM, not in React state, so they have to be
  // re-measured after each relevant commit rather than computed inline
  // during render — render runs before the browser has applied whatever
  // layout change (a card moving zones, a window resize) triggered this
  // update, so an inline getBoundingClientRect() here would read the
  // stale, pre-update position for that one frame.
  const [rects, setRects] = useState<Record<string, DOMRect>>({});
  useLayoutEffect(() => {
    const measure = () => {
      const next: Record<string, DOMRect> = {};
      neededIds.forEach((id) => {
        const el = document.querySelector(`[data-card-id="${id}"]`);
        if (el) next[id] = el.getBoundingClientRect();
      });
      setRects(next);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neededIds, state]);

  if (!state) return null;

  const shapes = arrows
    .map((arrow) => {
      const from = rects[arrow.fromCardId];
      const to = rects[arrow.toCardId];
      if (!from || !to) return null;
      return { id: arrow.id, g: arrowGeometry(sourcePoint(from), targetPoint(to)) };
    })
    .filter((p): p is { id: string; g: ArrowGeometry } => !!p);

  const draftFrom = arrowDraft ? rects[arrowDraft.fromCardId] : null;
  const draftG = draftFrom && arrowDraft ? arrowGeometry(sourcePoint(draftFrom), { x: arrowDraft.x, y: arrowDraft.y }) : null;

  return (
    <svg className="arrow-layer">
      {shapes.map(({ id, g }) => (
        <g key={id} className="arrow-line-group" onClick={() => dispatch({ type: 'REMOVE_ARROW', player: activeViewer, arrowId: id })}>
          <path d={g.spine} className="arrow-hit" />
          <ArrowShape g={g} gradId={`arrow-grad-${id}`} />
        </g>
      ))}
      {draftG && (
        <g className="arrow-draft">
          <ArrowShape g={draftG} gradId="arrow-grad-draft" draft />
        </g>
      )}
    </svg>
  );
}
