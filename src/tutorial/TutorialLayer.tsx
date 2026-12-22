import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useGameStore } from '../engine/store';
import { PHASES, turnStep } from '../engine/turnStep';
import { useUIStore } from '../engine/uiStore';
import { SettingsIcon } from '../components/icons';
import { ZoneCorners } from '../components/ZoneCorners';
import { LeylineBackdrop } from '../components/LeylineBackdrop';
import { preloadLeylineBackdrop } from '../components/leylineVideo';
import { VictoryMusic } from '../components/MatchFlow';
import { SFX, hoverSoundFor, playSfx } from '../audio/sfx';
import { C } from './decks';
import type { Bubble, Hint } from './director';
import { LINES } from './lines';
import { Showcase } from './Showcase';
import { preloadTutorialSounds } from './sounds';
import { useTutorialStore } from './tutorialStore';
import { speak } from './voice';
import './tutorial.css';

// What the tutorial draws over the board: the rest of the board dimmed
// around whatever the step is about, Curasais's speech bubble beside it, and a
// pointer showing the gesture. None of it takes the pointer except the
// bubble's button — the board underneath stays live, and the director
// (director.ts) decides which moves count.

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PAD = 6;
/** How far the bubble keeps from what it points at, and from the window's edges. */
const GAP = 22;
const EDGE = 12;
const TURNS = 6;

function boxOf(selector: string): Box | null {
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
}

const same = (a: (Box | null)[], b: (Box | null)[]) =>
  a.length === b.length &&
  a.every((p, i) => {
    const q = b[i];
    return p === q || (!!p && !!q && Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5 && Math.abs(p.w - q.w) < 0.5 && Math.abs(p.h - q.h) < 0.5);
  });

/** Where each selector's element is on screen, kept up to date as cards move, grow on hover and resize. */
function useBoxes(selectors: string[]): (Box | null)[] {
  const key = selectors.join('\n');
  const [boxes, setBoxes] = useState<(Box | null)[]>([]);
  useLayoutEffect(() => {
    const list = key ? key.split('\n') : [];
    const measure = () => setBoxes((prev) => {
      const next = list.map(boxOf);
      return same(prev, next) ? prev : next;
    });
    measure();
    let frame = 0;
    const tick = () => {
      measure();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [key]);
  return boxes;
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));

type Side = 'left' | 'right' | 'top' | 'bottom' | 'none';

/** Beside what it's about, on whichever side covers the least of what's lit. */
/** As wide as an enlarged card beside the cursor. */
const CARD_ROOM = 380;

function placeBubble(w: number, h: number, anchor: Box | null, lit: Box[]): { x: number; y: number; side: Side } {
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (!anchor) return { x: (W - w) / 2, y: Math.max(EDGE, H * 0.24 - h / 2), side: 'none' };
  const cx = anchor.x + anchor.w / 2;
  const cy = anchor.y + anchor.h / 2;
  const spots: { x: number; y: number; side: Side }[] = [
    { x: cx - w / 2, y: anchor.y - GAP - h, side: 'top' },
    { x: anchor.x + anchor.w + GAP, y: cy - h / 2, side: 'right' },
    { x: anchor.x - GAP - w, y: cy - h / 2, side: 'left' },
    { x: cx - w / 2, y: anchor.y + anchor.h + GAP, side: 'bottom' },
  ];
  // Or beside everything lit at once: clear of both ends of a drag.
  const x0 = Math.min(...lit.map((b) => b.x));
  const y0 = Math.min(...lit.map((b) => b.y));
  const x1 = Math.max(...lit.map((b) => b.x + b.w));
  const y1 = Math.max(...lit.map((b) => b.y + b.h));
  const allX = (x0 + x1) / 2 - w / 2;
  const allY = (y0 + y1) / 2 - h / 2;
  if (lit.length > 1) {
    spots.push(
      { x: allX, y: y0 - GAP - h, side: 'top' },
      { x: x1 + GAP, y: allY, side: 'right' },
      { x: x0 - GAP - w, y: allY, side: 'left' },
      { x: allX, y: y1 + GAP, side: 'bottom' },
    );
  }
  let best = spots[0];
  let bestCost = Infinity;
  spots.forEach((s, i) => {
    const x = clamp(s.x, EDGE, W - w - EDGE);
    const y = clamp(s.y, EDGE, H - h - EDGE);
    const box = { x, y, w, h };
    // Covering the anchor itself is worst; then covering anything else lit; then being pushed off its spot.
    const cost = overlap(box, anchor) * 20 + lit.reduce((n, b) => n + overlap(box, b), 0) * 4 + Math.hypot(x - s.x, y - s.y) * 20 + i;
    if (cost < bestCost) {
      bestCost = cost;
      best = { x, y, side: s.side };
    }
  });
  return best;
}

/** **Bold** is a game term. */
function Words({ text }: { text: string }) {
  return (
    <>
      {text.split('**').map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}
    </>
  );
}

/** Which phase we're in, on every bubble. */
function PhaseTag() {
  const name = useGameStore((s) => {
    const at = s.state && turnStep(s.state, 'p1');
    return at ? PHASES.find((p) => p.id === at.phase)!.name : null;
  });
  const turn = useGameStore((s) => s.state?.turn);
  return name && <span className="tut-phase">{`Turn ${turn} · ${name}`}</span>;
}

function SpeechBubble({ bubble, anchor, lit }: { bubble: Bubble; anchor: Box | null; lit: Box[] }) {
  const next = useTutorialStore((s) => s.next);
  const nudges = useTutorialStore((s) => s.nudges);
  const portrait = useGameStore((s) => s.state?.cards[C.lord]);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setSize({ w: el.offsetWidth, h: el.offsetHeight });
  }, [bubble.id, bubble.text]);

  // Wrong moves shake it; the count it mounted with doesn't.
  const before = useRef(nudges);
  const nudged = nudges - before.current;

  // Enter or Space reads on, unless something else has the keyboard.
  useEffect(() => {
    if (!bubble.next) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('button, input, textarea, select, a')) return;
      e.preventDefault();
      next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bubble.next, next]);

  const spot =
    bubble.aside && anchor
      ? {
          x: clamp(anchor.x + anchor.w + CARD_ROOM, EDGE, window.innerWidth - size.w - EDGE),
          y: clamp(anchor.y + anchor.h / 2 - size.h / 2, EDGE, window.innerHeight - size.h - EDGE),
          side: 'none' as const,
        }
      : placeBubble(size.w, size.h, anchor, lit);
  // The tail sits where the bubble faces what it points at.
  const tail: CSSProperties =
    anchor && (spot.side === 'top' || spot.side === 'bottom')
      ? { left: clamp(anchor.x + anchor.w / 2 - spot.x, 26, size.w - 26) }
      : anchor
        ? { top: clamp(anchor.y + anchor.h / 2 - spot.y, 26, size.h - 26) }
        : {};
  const face = portrait?.isFlipped ? portrait.backImageUrl : portrait?.imageUrl;

  return (
    <div ref={ref} className="tut-bubble" style={{ left: spot.x, top: spot.y, visibility: size.w ? 'visible' : 'hidden' }} role="dialog" aria-live="polite">
      <div key={nudged} className={`tut-bubble-body${nudged ? ' is-nudged' : ''}`}>
        {spot.side !== 'none' && <i className={`tut-tail tut-tail-${spot.side}`} style={tail} aria-hidden="true" />}
        <div className="tut-face" style={{ backgroundImage: face ? `url("${face}")` : undefined }} aria-hidden="true" />
        <div className="tut-words">
          <span className="tut-head">
            <span className="tut-title">{bubble.title ?? 'Curasais'}</span>
            <PhaseTag />
          </span>
          <p>
            <Words text={bubble.text} />
          </p>
          {bubble.next ? (
            <button
              type="button"
              className="btn-gold tut-next"
              onPointerOver={hoverSoundFor}
              onClick={() => {
                playSfx(SFX.click);
                next();
              }}
            >
              {bubble.next}
            </button>
          ) : (
            <span className="tut-cue">{nudged ? 'Not quite. Follow the glowing light.' : 'Your move'}</span>
          )}
        </div>
      </div>
    </div>
  );
}

/** A hand showing the move: dragging from one place to another, or tapping. */
function Pointer({ hint }: { hint: Hint }) {
  const from = useBoxes(hint.at).find((b) => !!b);
  const [to] = useBoxes(hint.to ? [hint.to] : []);
  if (!from || (hint.to && !to)) return null;
  const x = from.x + from.w / 2;
  // On the part of it that shows: the hand's cards run off the bottom of the window.
  const shows = Math.min(from.h, window.innerHeight - from.y);
  const y = from.y + shows * (hint.kind === 'drag' ? 0.5 : 0.62);
  const move = to ? { '--tut-dx': `${to.x + to.w / 2 - x}px`, '--tut-dy': `${to.y + to.h / 2 - y}px` } : {};
  return (
    <div className={`tut-pointer tut-pointer-${hint.kind}`} style={{ left: x, top: y, ...move } as CSSProperties} aria-hidden="true">
      <svg viewBox="0 0 32 32">
        <path d="M7 3.5 L7 24.5 L12.4 19.6 L16 28 L20.2 26.2 L16.6 18 L24 17.4 Z" />
      </svg>
    </div>
  );
}

function Spotlight({ bubble }: { bubble: Bubble }) {
  const boxes = useBoxes(bubble.lit);
  const lit = boxes.filter((b): b is Box => !!b);
  const waiting = !bubble.next;
  return (
    <>
      <svg className="tut-dim" aria-hidden="true">
        <defs>
          <mask id="tut-holes">
            <rect width="100%" height="100%" fill="#fff" />
            {lit.map((b, i) => (
              <rect key={i} x={b.x - PAD} y={b.y - PAD} width={b.w + PAD * 2} height={b.h + PAD * 2} rx="10" fill="#000" />
            ))}
          </mask>
        </defs>
        <rect width="100%" height="100%" mask="url(#tut-holes)" />
      </svg>
      {lit.map((b, i) => (
        <div
          key={i}
          className={`tut-ring${waiting ? ' is-asking' : ''}`}
          style={{ left: b.x - PAD, top: b.y - PAD, width: b.w + PAD * 2, height: b.h + PAD * 2 }}
          aria-hidden="true"
        />
      ))}
      {bubble.showcase && <Showcase id={bubble.showcase} />}
      {bubble.hint && <Pointer hint={bubble.hint} />}
      {bubble.line && <SpeechBubble key={bubble.id} bubble={bubble} anchor={boxes[0] ?? lit[0] ?? null} lit={lit} />}
    </>
  );
}

const LEARNED: [string, string][] = [
  ['The phases', 'Beginning, Action, Combat, Concentrate. The turn track shows where you are.'],
  ['Attacking', 'Once a turn: as your Action, or right after one. Attacking and blocking exhaust a creature.'],
  ['Concentrate', 'Only ready Leylines with Concentrate on them, and not on a turn you use an Edict.'],
  ['Your Nexus Lord', 'Click it for its Edict, and meet its goal to Ascend. Your cards read its Intelligence and Leadership.'],
  ['Responding', 'With Intervene and a few ready Leylines, you can answer your opponent.'],
  ['Reading cards', 'Point at any card you can see, even one still being cast.'],
];

/** Curasais speaks up once "Victory" has landed and their bubble is in. */
const CONGRATS = 't6-10-congratulations';
const CONGRATS_AFTER_MS = 1300;

function Ending() {
  const start = useTutorialStore((s) => s.start);
  const leave = useTutorialStore((s) => s.leave);
  const lord = useGameStore((s) => s.state?.cards[C.lord]);
  const face = lord?.isFlipped ? lord.backImageUrl : lord?.imageUrl;
  useEffect(() => speak(CONGRATS, CONGRATS_AFTER_MS), []);
  return (
    <div className="match-outro tut-outro" style={{ '--outro': '#ffd66b' } as CSSProperties}>
      <VictoryMusic />
      <div className="match-outro-backdrop" />
      <LeylineBackdrop />
      <div className="match-outro-card tut-outro-card" role="dialog" aria-modal="true" aria-label="Tutorial complete">
        <ZoneCorners className="zone-corners-flush" />
        <span className="match-outro-kicker">Tutorial complete</span>
        <h1 className="match-outro-title">Victory</h1>
        <div className="tut-congrats">
          <div className="tut-face" style={{ backgroundImage: face ? `url("${face}")` : undefined }} aria-hidden="true" />
          <div className="tut-congrats-words">
            <span className="tut-title">Curasais</span>
            <p>
              <Words text={LINES[CONGRATS]} />
            </p>
          </div>
        </div>
        <ul className="tut-learned">
          {LEARNED.map(([name, what], i) => (
            <li key={name} style={{ animationDelay: `${1 + i * 0.1}s` }}>
              <b>{name}</b>
              <span>{what}</span>
            </li>
          ))}
        </ul>
        <div className="tut-byhand">
          <b>Real games work the same way</b>
          <p>
            Damage, counters and triggers are handled for you. If you ever need to fix something by hand, click <b>Health</b> or <b>Focus</b> to change it, or
            right-click a card.
          </p>
        </div>
        <div className="match-outro-actions">
          <button type="button" className="btn-gold btn-ornate" onPointerOver={hoverSoundFor} onClick={leave}>
            Choose a deck
          </button>
          <button type="button" className="match-outro-ghost" onClick={start}>
            Play it again
          </button>
        </div>
      </div>
    </div>
  );
}

export function TutorialLayer() {
  const bubble = useTutorialStore((s) => s.bubble);
  const won = useTutorialStore((s) => s.won);
  const turn = useGameStore((s) => s.state?.turn ?? 1);

  useEffect(preloadTutorialSounds, []);
  // Read aloud once, however many moves the line takes.
  const line = bubble?.line;
  useEffect(() => (line ? speak(line) : undefined), [line]);
  useEffect(() => {
    if (turn >= TURNS) preloadLeylineBackdrop();
  }, [turn]);

  // The enlarged card only goes away when the mouse moves, so a card that
  // moved or died under a still mouse would leave it sitting on the bubble.
  // One that's still being pointed at stays up.
  useEffect(() => {
    const { hoveredCardId, setHoveredCard } = useUIStore.getState();
    if (hoveredCardId && (won || !document.querySelector(`[data-card-id="${CSS.escape(hoveredCardId)}"]:hover`))) setHoveredCard(null);
  }, [bubble?.id, won]);

  // Right-click menus are for doing things by hand: not here.
  useEffect(() => {
    document.body.classList.add('tut-active');
    const onMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('contextmenu', onMenu, true);
    return () => {
      document.body.classList.remove('tut-active');
      window.removeEventListener('contextmenu', onMenu, true);
    };
  }, []);

  return createPortal(
    <>
      {bubble && !won && <Spotlight bubble={bubble} />}
      {won && <Ending />}
    </>,
    document.body,
  );
}

/** In the sidebar, in place of the usual buttons: how far along you are, and the way out. */
export function TutorialPanel() {
  const turn = useGameStore((s) => s.state?.turn ?? 1);
  const start = useTutorialStore((s) => s.start);
  const leave = useTutorialStore((s) => s.leave);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const pips = useMemo(() => Array.from({ length: TURNS }, (_, i) => i + 1), []);
  return (
    <div className="tut-panel">
      <div className="tut-panel-head">
        <span className="tut-panel-title">Tutorial</span>
        <button type="button" className="tut-panel-settings" title="Settings" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
          <SettingsIcon />
        </button>
      </div>
      <ol className="tut-pips" aria-label={`Turn ${turn} of ${TURNS}`}>
        {pips.map((n) => (
          <li key={n} className={n < turn ? 'is-done' : n === turn ? 'is-now' : undefined}>
            {n}
          </li>
        ))}
      </ol>
      <div className="tut-panel-actions">
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Start the tutorial over from the beginning?')) start();
          }}
        >
          Start over
        </button>
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Leave the tutorial? You can start it again any time.')) leave();
          }}
        >
          Leave tutorial
        </button>
      </div>
    </div>
  );
}
