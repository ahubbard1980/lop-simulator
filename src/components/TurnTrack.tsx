import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { PHASES, turnStep, type TurnStep } from '../engine/turnStep';
import { fxLeft } from './landFlight';

// The turn track, above the chat log: the turn's four phases, the step of
// this one we're on, who the game is waiting on, and what this phase is for
// (engine/turnStep.ts).
// The board keeps its own banners for each moment; this is the steady
// "you are here".

/** How long Ready and Draw each show as a new turn begins: they happen at once, but players should see them go by. */
const AUTO_STEP_MS = 650;

export function TurnTrack() {
  const state = useGameStore((s) => s.state);
  const viewer = useUIStore((s) => s.activeViewer);
  const choosingAttackers = useUIStore((s) => s.combatPlan?.kind === 'attack');
  const turn = state?.turn ?? 0;

  // A new turn: tick Ready, then Draw, before settling on where it really is.
  const [auto, setAuto] = useState<'ready' | 'draw' | null>(null);
  const lastTurn = useRef(turn);
  useEffect(() => {
    if (turn <= lastTurn.current) {
      lastTurn.current = turn;
      return;
    }
    lastTurn.current = turn;
    setAuto('ready');
    const a = window.setTimeout(() => setAuto('draw'), AUTO_STEP_MS);
    const b = window.setTimeout(() => setAuto(null), AUTO_STEP_MS * 2);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [turn]);

  // Combat is settled at once, then its blows are shown one by one: stay on
  // Damage until they've all landed, rather than jumping ahead of the fight.
  const real = state ? turnStep(state, viewer, choosingAttackers) : null;
  const [held, setHeld] = useState<TurnStep | null>(null);
  const lastCombat = useRef<TurnStep | null>(null);
  const inCombat = real?.phase === 'combat';
  if (inCombat) lastCombat.current = real;
  useEffect(() => {
    if (inCombat || !lastCombat.current) return;
    const was = lastCombat.current;
    lastCombat.current = null;
    setHeld({ ...was, step: 'damage', who: [], response: false, text: 'Combat damage is dealt' });
    const began = performance.now();
    // The blows are queued just after combat ends, so give them a moment to register.
    const t = window.setInterval(() => {
      if (performance.now() - began > 400 && fxLeft() <= 0) {
        window.clearInterval(t);
        setHeld(null);
      }
    }, 150);
    return () => {
      window.clearInterval(t);
      setHeld(null);
    };
  }, [inCombat]);

  if (!state || !real) return null;
  const now: TurnStep = auto
    ? { phase: 'begin', step: auto, who: [], text: auto === 'ready' ? 'Everything readies' : 'Both players draw a card' }
    : (held ?? real);
  const phaseAt = PHASES.findIndex((p) => p.id === now.phase);
  const phase = PHASES[phaseAt];
  const steps = phase.steps.filter((s) => !now.skip?.includes(s.id));
  const stepAt = steps.findIndex((s) => s.id === now.step);
  const name = (p: string) => (p === viewer ? 'You' : (state.players[p as 'p1' | 'p2']?.name ?? 'Opponent'));
  const who = now.who.length === 2 ? 'Both' : now.who.length === 1 ? name(now.who[0]) : null;
  const seat = now.who.length === 1 ? `seat-${now.who[0]}` : 'seat-both';

  return (
    <div className="turn-track" role="status" aria-label={`Turn ${turn}: ${phase.name}, ${now.text}`}>
      <div className="turn-track-head">
        <span className="turn-track-title">Turn {turn}</span>
        <span className="turn-track-init">{name(state.initiative) === 'You' ? 'You have' : `${name(state.initiative)} has`} Initiative</span>
      </div>
      <ol className="turn-track-phases">
        {PHASES.map((p, i) => (
          <li key={p.id} className={`turn-track-phase${i === phaseAt ? ' is-now' : i < phaseAt ? ' is-past' : ''}`} title={p.rule}>
            {p.name}
          </li>
        ))}
      </ol>
      <ol className="turn-track-steps">
        {steps.map((s, i) => (
          <li key={s.id} className={`turn-track-step${i === stepAt ? ' is-now' : i < stepAt ? ' is-done' : ''}`}>
            {s.name}
          </li>
        ))}
      </ol>
      <div className={`turn-track-line${now.response ? ' is-response' : ''}`}>
        {who && <span className={`turn-track-who ${seat}`}>{who}</span>}
        <span className="turn-track-text">{now.text}</span>
      </div>
      <p className="turn-track-rule">{phase.rule}</p>
    </div>
  );
}
