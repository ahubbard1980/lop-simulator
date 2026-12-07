import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';

// Board-wide flourishes for the two "whose go is it" moments:
//   • New Turn — a gold flare runs along the divider, a banner announces the
//     turn number and who has Initiative, light sweeps into that player's
//     half and embers drift toward it.
//   • Pass Action — a comet of light leaves the passer's Pass Action button,
//     arcs across the board and bursts on the receiver's, whose half glows.
// Both are driven by state changes, not button clicks, so they also play on
// the other client in an online game (and for the opponent's moves). Purely
// decorative: the overlay never takes pointer events.

type Point = { x: number; y: number };
type Fx =
  | { kind: 'turn'; id: number; turn: number; toMe: boolean }
  | { kind: 'action'; id: number; toMe: boolean; from: Point; to: Point; width: number };

const TURN_FX_MS = 2100;
const ACTION_FX_MS = 1500;
const EMBERS = 18;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Center of the Pass Action button on one half, in the overlay's coordinates. */
function buttonCenter(surface: HTMLElement, half: 'top' | 'bottom'): Point {
  const box = surface.getBoundingClientRect();
  const btn = surface.querySelector(`.board-half-${half} .pass-action-btn`);
  if (btn) {
    const r = btn.getBoundingClientRect();
    return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top };
  }
  return { x: box.width / 2, y: half === 'top' ? box.height * 0.25 : box.height * 0.75 };
}

export function TurnFx() {
  const turn = useGameStore((s) => s.state?.turn);
  const initiative = useGameStore((s) => s.state?.initiative);
  const actionHolder = useGameStore((s) => s.state?.actionHolder);
  const activeViewer = useUIStore((s) => s.activeViewer);
  const rootRef = useRef<HTMLDivElement>(null);
  const prevRef = useRef<{ turn?: number; initiative?: string; actionHolder?: string } | null>(null);
  const [fx, setFx] = useState<Fx | null>(null);

  useLayoutEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { turn, initiative, actionHolder };
    // First sight of a game (load, join, restart) isn't a change to animate.
    if (!prev || prev.turn === undefined || turn === undefined || prefersReducedMotion()) return;
    const id = Date.now();
    if (turn > prev.turn && initiative !== prev.initiative) {
      setFx({ kind: 'turn', id, turn, toMe: initiative === activeViewer });
    } else if (turn === prev.turn && actionHolder && actionHolder !== prev.actionHolder) {
      const surface = rootRef.current?.parentElement;
      if (!surface) return;
      const toMe = actionHolder === activeViewer;
      setFx({
        kind: 'action',
        id,
        toMe,
        from: buttonCenter(surface, toMe ? 'top' : 'bottom'),
        to: buttonCenter(surface, toMe ? 'bottom' : 'top'),
        width: surface.clientWidth,
      });
    }
    // Only the game state's changes trigger an effect — switching the
    // viewing seat is not a pass.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, initiative, actionHolder]);

  useEffect(() => {
    if (!fx) return;
    const t = window.setTimeout(() => setFx((cur) => (cur?.id === fx.id ? null : cur)), fx.kind === 'turn' ? TURN_FX_MS : ACTION_FX_MS);
    return () => window.clearTimeout(t);
  }, [fx]);

  return (
    <div ref={rootRef} className="turnfx" aria-hidden="true">
      {fx?.kind === 'turn' && <TurnBurst key={fx.id} turn={fx.turn} toMe={fx.toMe} />}
      {fx?.kind === 'action' && <ActionComet key={fx.id} fx={fx} />}
    </div>
  );
}

function TurnBurst({ turn, toMe }: { turn: number; toMe: boolean }) {
  // Embers rise off the divider and drift into the half that now has
  // Initiative — fixed per burst so a re-render doesn't reshuffle them.
  const embers = useMemo(
    () =>
      Array.from({ length: EMBERS }, (_, i) => ({
        left: 8 + ((i + Math.random()) / EMBERS) * 84,
        dx: (Math.random() - 0.5) * 80,
        dy: (60 + Math.random() * 160) * (toMe ? 1 : -1),
        size: 2 + Math.random() * 3,
        delay: 120 + Math.random() * 420,
        dur: 900 + Math.random() * 600,
      })),
    [toMe],
  );
  const side = toMe ? 'bottom' : 'top';
  return (
    <>
      <div className={`turnfx-wash turnfx-wash-${side}`} />
      <div className="turnfx-flare" />
      <div className="turnfx-ring" />
      <div className="turnfx-ring turnfx-ring-late" />
      {embers.map((e, i) => (
        <span
          key={i}
          className="turnfx-ember"
          style={
            {
              left: `${e.left}%`,
              width: e.size,
              height: e.size,
              animationDelay: `${e.delay}ms`,
              animationDuration: `${e.dur}ms`,
              '--dx': `${e.dx}px`,
              '--dy': `${e.dy}px`,
            } as React.CSSProperties
          }
        />
      ))}
      <div className={`turnfx-banner${toMe ? ' turnfx-banner-mine' : ''}`}>
        <div className="turnfx-ribbon" />
        <div className="turnfx-banner-content">
          <span className="turnfx-rule turnfx-rule-left" />
          <div className="turnfx-text">
            <div className="turnfx-title">Turn {turn}</div>
            <div className="turnfx-sub">{toMe ? 'Your Initiative' : 'Opponent’s Initiative'}</div>
          </div>
          <span className="turnfx-rule turnfx-rule-right" />
        </div>
      </div>
    </>
  );
}

function ActionComet({ fx }: { fx: Extract<Fx, { kind: 'action' }> }) {
  const { from, to } = fx;
  // Bow the path out sideways (perpendicular to the straight line), toward
  // the middle of the board, so it reads as a throw rather than a slide.
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  let nx = -(to.y - from.y) / len;
  let ny = (to.x - from.x) / len;
  if ((fx.width / 2 - mx) * nx < 0) {
    nx = -nx;
    ny = -ny;
  }
  const bow = Math.min(220, len * 0.28);
  const path = `path('M ${from.x} ${from.y} Q ${mx + nx * bow} ${my + ny * bow} ${to.x} ${to.y}')`;
  const at = (p: Point): React.CSSProperties => ({ left: p.x, top: p.y });
  const side = fx.toMe ? 'bottom' : 'top';
  return (
    <>
      <div className={`actionfx-halo actionfx-halo-${side}`} />
      <div className="actionfx-release" style={at(from)} />
      <div className="actionfx-tail" style={{ offsetPath: path }} />
      <div className="actionfx-orb actionfx-head" style={{ offsetPath: path }} />
      <div className="actionfx-burst" style={at(to)} />
      <div className="actionfx-burst actionfx-burst-late" style={at(to)} />
      <div className={`actionfx-label actionfx-label-${side}`} style={at(to)}>
        {fx.toMe ? 'Your Action' : 'Action passed'}
      </div>
    </>
  );
}
