import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';

// Where an arrow visually starts/ends on a card: bottom-center (right where
// the arrow-button handle sits) for the source, dead-center for the target
// — reads as "pointing into" the target rather than just grazing its edge.
function sourcePoint(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.bottom - 6 };
}
/** In combat an arrow leaves the edge of the card that faces what it's going for. */
function facingPoint(rect: DOMRect, to: DOMRect) {
  const up = to.top + to.height / 2 < rect.top + rect.height / 2;
  return { x: rect.left + rect.width / 2, y: up ? rect.top + 8 : rect.bottom - 8 };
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
/** Gold by hand; red for an attack, blue for a block. */
type Tone = 'attack' | 'block';
const TONES: Record<Tone | 'gold', [string, string]> = { gold: ['#e8c977', '#fff1c4'], attack: ['#ff6a4a', '#ffd0bf'], block: ['#6fb4ff', '#dcefff'] };

function ArrowShape({ g, gradId, draft = false, tone }: { g: ArrowGeometry; gradId: string; draft?: boolean; tone?: Tone }) {
  const [body, tip] = TONES[tone ?? 'gold'];
  return (
    <>
        <defs>
          <linearGradient id={gradId} gradientUnits="userSpaceOnUse" x1={g.from.x} y1={g.from.y} x2={g.to.x} y2={g.to.y}>
            <stop offset="0" stopColor={body} stopOpacity="0.35" />
            <stop offset="0.6" stopColor={body} stopOpacity="0.9" />
            <stop offset="1" stopColor={tip} />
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
    const plan = useUIStore((s) => s.combatPlan);
    // A hunter being aimed (CombatBar): its red arrow follows the pointer.
    const aim = plan?.kind === 'attack' && plan.now && plan.now in plan.picks ? plan.now : null;
    const pointer = useRef<{ x: number; y: number } | null>(null);
    const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
    useEffect(() => {
      const seen = (e: PointerEvent) => (pointer.current = { x: e.clientX, y: e.clientY });
      window.addEventListener('pointermove', seen, true);
      return () => window.removeEventListener('pointermove', seen, true);
    }, []);
    useEffect(() => {
      setCursor(aim ? pointer.current : null);
      if (!aim) return;
      const follow = (e: PointerEvent) => setCursor({ x: e.clientX, y: e.clientY });
      window.addEventListener('pointermove', follow, true);
      return () => window.removeEventListener('pointermove', follow, true);
    }, [aim]);
    // The combat under way, and what's being chosen for it.
    const fights = useMemo(() => {
      const out: { id: string; from: string; to: string; tone: Tone }[] = [];
      if (!state) return out;
      const lordOf = (of: string) => Object.values(state.cards).find((c) => c.zone === 'nexusLord' && c.owner !== state.cards[of]?.owner)?.id ?? '';
      const add = (from: string, to: string, tone: Tone) => to && out.push({ id: `${tone}-${from}`, from, to, tone });
      const planned = plan?.kind === 'block' ? plan.picks : {};
      const combat = state.combat;
      combat?.attacks.forEach((a) => {
        const blocked = a.blockers.length > 0 || Object.values(planned).includes(a.cardId);
        if (a.prey) add(a.cardId, a.prey, 'attack');
        else if (!blocked) add(a.cardId, lordOf(a.cardId), 'attack');
        a.blockers.forEach((b) => add(b, a.cardId, 'block'));
      });
      Object.entries(planned).forEach(([b, a]) => a && add(b, a, 'block'));
      if (plan?.kind === 'attack') Object.entries(plan.picks).forEach(([a, prey]) => a !== aim && add(a, prey ?? lordOf(a), 'attack'));
      return out;
    }, [state, plan, aim]);
    const arrows = useMemo(() => (state ? Object.values(state.arrows) : []), [state]);

    const neededIds = useMemo(() => {
      const ids = new Set<string>();
      arrows.forEach((a) => {
        ids.add(a.fromCardId);
        ids.add(a.toCardId);
      });
      if (arrowDraft) ids.add(arrowDraft.fromCardId);
      if (aim) ids.add(aim);
      fights.forEach((f) => ids.add(f.from).add(f.to));
      return ids;
    }, [arrows, arrowDraft, fights, aim]);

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
          const all = Array.from(document.querySelectorAll(`[data-card-id="${id}"]`));
          const el = all.find((e) => e.closest('.player-area, .stack-line')) ?? all[0];
          if (el) next[id] = el.getBoundingClientRect();
        });
        setRects(next);
      };
      measure();
      // Cards turn and shuffle along for a moment after things change.
      const later = [140, 420, 1000].map((ms) => window.setTimeout(measure, ms));
      window.addEventListener('resize', measure);
      return () => {
        later.forEach((t) => window.clearTimeout(t));
        window.removeEventListener('resize', measure);
      };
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
    const aimFrom = aim ? rects[aim] : null;
    // Hidden while the pointer is still on the hunter itself.
  const off = cursor && aimFrom ? Math.hypot(cursor.x - (aimFrom.left + aimFrom.width / 2), cursor.y - (aimFrom.top + aimFrom.height / 2)) : 0;
  const aimTo = cursor && aimFrom && off > aimFrom.height * 0.6 ? cursor : null;
    const aimG = aimFrom && aimTo ? arrowGeometry(facingPoint(aimFrom, new DOMRect(aimTo.x, aimTo.y, 0, 0)), aimTo) : null;

    return (
      <>
      <svg className="arrow-layer">
        {shapes.map(({ id, g }) => (
          <g key={id} className="arrow-line-group" onClick={() => dispatch({ type: 'REMOVE_ARROW', player: activeViewer, arrowId: id })}>
            <path d={g.spine} className="arrow-hit" />
            <ArrowShape g={g} gradId={`arrow-grad-${id}`} />
          </g>
        ))}
        {fights.map(({ id, from, to, tone }) => {
          const a = rects[from];
          const b = rects[to];
          return (
            a &&
            b && (
              <g key={id} className={`arrow-fight is-${tone}`}>
                <ArrowShape g={arrowGeometry(facingPoint(a, b), targetPoint(b))} gradId={`arrow-grad-${id}`} tone={tone} />
              </g>
            )
          );
        })}
        {draftG && (
          <g className="arrow-draft">
            <ArrowShape g={draftG} gradId="arrow-grad-draft" draft />
          </g>
        )}
      </svg>
      {/* A hunter being aimed: over the attack bar, which sits between it and its prey. */}
      {aimG && (
        <svg className="arrow-layer is-aim">
          <g className="arrow-fight is-attack arrow-aim">
            <ArrowShape g={aimG} gradId="arrow-grad-aim" draft tone="attack" />
          </g>
        </svg>
      )}
    </>
  );
}
