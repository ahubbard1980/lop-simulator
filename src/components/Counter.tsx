import { useEffect, useRef, useState } from 'react';
import { SFX, playSfx, preloadSfx } from '../audio/sfx';
import { useMultiplayerStore } from '../net/multiplayerStore';

interface CounterProps {
  label: string;
  value: number;
  /** Picks the change animation's palette/feel: health heals green / wounds red, focus surges / drains blue. */
  kind?: 'health' | 'focus';
  onIncrement: () => void;
  onDecrement: () => void;
  onSetExact: (value: number) => void;
}

/** A floating "+N"/"−N" stays up this long; rapid clicks inside the window add into one running total. */
const FLOAT_MS = 1100;
const COMBO_MS = 900;

let fxSeq = 0;

// Left-click increments, right-click decrements. Setting an exact value goes
// through the small pencil button that shows on hover — not double-click,
// which rapid clicking up or down kept triggering.
//
// Every change (from any source — your clicks, the opponent's in an online
// game, undo) animates: the number rolls over to the new value, the value
// flashes and either swells (gain) or flinches (loss), and a "+N"/"−N"
// floats off it. Clicking repeatedly keeps one running total ("+3") rather
// than stacking a pile of "+1"s. The animated pieces never take pointer
// events, so the clickable value stays the same element throughout.
export function Counter({ label, value, kind = 'health', onIncrement, onDecrement, onSetExact }: CounterProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));

  const rowRef = useRef<HTMLDivElement>(null);
  const prevRef = useRef(value);
  const comboRef = useRef<{ total: number; at: number } | null>(null);
  const [fx, setFx] = useState<{ id: number; from: number; dir: 'up' | 'down'; total: number } | null>(null);

  useEffect(() => {
    preloadSfx(SFX.focusTick);
    if (kind === 'focus') {
      preloadSfx(SFX.focusGain);
      preloadSfx(SFX.focusLoss);
    }
  }, [kind]);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = value;
    if (prev === value) return;
    const delta = value - prev;
    const now = performance.now();
    const combo = comboRef.current;
    const total = combo && now - combo.at < COMBO_MS && Math.sign(combo.total) === Math.sign(delta) ? combo.total + delta : delta;
    comboRef.current = { total, at: now };
    // A sound with every change (not while catching up on the log): Focus
    // swells up or down, Health ticks.
    const net = useMultiplayerStore.getState();
    if (net.mySeat === null || net.synced) playSfx(kind === 'focus' ? (delta > 0 ? SFX.focusGain : SFX.focusLoss) : SFX.focusTick, rowRef.current);
    fxSeq += 1;
    setFx({ id: fxSeq, from: prev, dir: delta > 0 ? 'up' : 'down', total });
    // (kind never changes for a counter; a re-run with the same value is a no-op.)
  }, [value, kind]);

  useEffect(() => {
    if (!fx) return;
    const t = window.setTimeout(() => setFx((cur) => (cur?.id === fx.id ? null : cur)), FLOAT_MS);
    return () => window.clearTimeout(t);
  }, [fx]);

  const commit = () => {
    const n = parseInt(draft, 10);
    if (!Number.isNaN(n)) onSetExact(n);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className={`counter-row counter-${kind}`}>
        <span className="counter-label">{label}</span>
        <input
          className="counter-input"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      </div>
    );
  }

  const fxClass = fx ? ` counter-fx-${fx.dir}` : '';
  return (
    <div ref={rowRef} className={`counter-row counter-${kind}`}>
      <span className="counter-label">{label}</span>
      <span
        className={`counter-value${fxClass}`}
        onClick={onIncrement}
        onContextMenu={(e) => {
          e.preventDefault();
          onDecrement();
        }}
      >
        {/* Keyed per change so each one restarts its animations. */}
        <span key={fx?.id ?? 'still'} className={`counter-digits${fx ? ` counter-hit counter-hit-${fx.dir}` : ''}`}>
          {fx && <span className={`counter-digit counter-digit-out-${fx.dir}`}>{fx.from}</span>}
          <span className={`counter-digit${fx ? ` counter-digit-in-${fx.dir}` : ''}`}>{value}</span>
        </span>
        {fx && (
          <span key={`fx-${fx.id}`} className={`counter-burst counter-burst-${fx.dir}`} aria-hidden="true">
            <span className="counter-ring" />
            <span className="counter-spark counter-spark-1" />
            <span className="counter-spark counter-spark-2" />
            <span className="counter-spark counter-spark-3" />
            <span className="counter-spark counter-spark-4" />
            <span className="counter-float">
              {fx.total > 0 ? '+' : '−'}
              {Math.abs(fx.total)}
            </span>
          </span>
        )}
      </span>
      <button
        type="button"
        className="counter-edit"
        title={`Set ${label.toLowerCase()} to an exact value`}
        aria-label={`Set ${label.toLowerCase()} to an exact value`}
        onClick={() => {
          setDraft(String(value));
          setEditing(true);
        }}
      >
        <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 20h4L19 9l-4-4L4 16v4z" />
          <path d="M13.5 6.5l4 4" />
        </svg>
      </button>
    </div>
  );
}
