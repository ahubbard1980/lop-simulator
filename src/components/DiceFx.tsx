import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { useNetCatchingUp } from './revealState';
import { onDiceThrown, type DiceThrow as Throw } from './diceThrow';

// A d6 thrown onto the board whenever anyone rolls (ButtonBar's "Roll a d6"
// → ROLL_DICE). It comes in from the roller's own edge of the table,
// tumbles and bounces, and settles showing the rolled face, with a short
// "You rolled 4" tag under it, then fades.
//
// Driven by the shared game log rather than the button click, like TurnFx,
// so it plays on both clients in an online match (and for the opponent's
// rolls). The result is already decided by the seeded reducer; this only
// reads it from the log line ("… rolls a 4 (d6)"). Rolls that were already
// in the log when the board first appeared — page load, rejoin, a net
// catch-up — or that come back with Redo, don't replay.

const ROLL_LINE = /rolls a ([1-6]) \(d6\)$/;
const DICE_FX_MS = 3500;
const MAX_DICE = 3;

/** Cube rotation (x, y) that turns each face toward the viewer — the
 *  inverse of where .dicefx-face-N is mounted on the cube in index.css. */
const FACE_TURN: Record<number, [number, number]> = {
  1: [0, 0],
  2: [0, -90],
  3: [-90, 0],
  4: [90, 0],
  5: [0, 90],
  6: [0, 180],
};

/** Which of a 3×3 grid's cells (0–8, row by row) carry a pip, per face. */
const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

interface DieRoll {
  id: string;
  value: number;
  mine: boolean;
  who: string;
  style: CSSProperties;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

export function DiceFx() {
  const log = useGameStore((s) => s.state?.log);
  const activeViewer = useUIStore((s) => s.activeViewer);
  const catchingUp = useNetCatchingUp();
  const rootRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const timers = useRef<number[]>([]);
  const [dice, setDice] = useState<DieRoll[]>([]);
  const spawnRef = useRef<(fresh: Throw[]) => void>(() => {});

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  useLayoutEffect(() => {
    if (!log) {
      seen.current = null;
      return;
    }
    const firstSight = seen.current === null;
    const known = (seen.current ??= new Set());
    const fresh: Throw[] = [];
    for (const entry of log) {
      if (entry.kind !== 'action' || !entry.player || known.has(entry.id)) continue;
      const match = ROLL_LINE.exec(entry.message);
      if (!match) continue;
      known.add(entry.id);
      if (!firstSight) fresh.push({ id: entry.id, value: Number(match[1]), player: entry.player });
    }
    if (!fresh.length || catchingUp) return;
    spawnRef.current(fresh);
    // Only new log lines start a throw — switching the viewing seat doesn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [log]);

  useEffect(() => {
    return onDiceThrown((rolls) => spawnRef.current(rolls));
  }, []);

  // Re-pointed every render so a throw sees the current seat and board.
  spawnRef.current = (fresh: Throw[]) => {
    const surface = rootRef.current;
    const w = surface?.clientWidth ?? 800;
    const h = surface?.clientHeight ?? 600;
    const players = useGameStore.getState().state?.players;
    const reduced = prefersReducedMotion();

    setDice((current) => {
      // Dice landing in the same half fan out beside each other.
      const slots = { mine: current.filter((d) => d.mine).length, theirs: current.filter((d) => !d.mine).length };
      const spawned = fresh.slice(-MAX_DICE).map((roll): DieRoll => {
        const mine = roll.player === activeViewer;
        const slot = mine ? slots.mine++ : slots.theirs++;
        // Lands a little into the roller's own half; extra dice in flight
        // at once fan out beside the first instead of stacking on it.
        const landX = 0.46 * w;
        const landY = (mine ? 0.62 : 0.38) * h;
        const fan = [0, 1.55, -1.55][slot % MAX_DICE];
        const [rx, ry] = FACE_TURN[roll.value];
        const rz = rand(-14, 14);
        return {
          id: roll.id,
          value: roll.value,
          mine,
          who: mine ? 'You' : (players?.[roll.player as keyof typeof players]?.name ?? 'Opponent'),
          style: {
            left: landX,
            top: landY,
            '--fan': fan,
            // Thrown in from just past the roller's edge of the board.
            '--sx': `${rand(-0.22, 0.22) * w}px`,
            '--sy': `${mine ? h - landY + 90 : -(landY + 90)}px`,
            // Several whole turns on every axis, unwinding onto the face.
            '--rx0': `${rx + (mine ? 1 : -1) * (720 + rand(0, 180))}deg`,
            '--ry0': `${ry + 540 + rand(0, 180)}deg`,
            '--rz0': `${rz + rand(-200, 200)}deg`,
            '--rx': `${rx}deg`,
            '--ry': `${ry}deg`,
            '--rz': `${rz}deg`,
          } as CSSProperties,
        };
      });
      return [...current, ...spawned].slice(-MAX_DICE);
    });
    for (const roll of fresh.slice(-MAX_DICE)) {
      timers.current.push(
        window.setTimeout(() => setDice((current) => current.filter((d) => d.id !== roll.id)), reduced ? 2200 : DICE_FX_MS),
      );
    }
  };

  return (
    <div ref={rootRef} className="dicefx" aria-hidden="true">
      {dice.map((d) => (
        <div key={d.id} className={`dicefx-die${d.mine ? ' dicefx-mine' : ''}`} style={d.style}>
          <div className="dicefx-throw">
            <div className="dicefx-shadow" />
            <div className="dicefx-hop">
              <div className="dicefx-cube">
                {[1, 2, 3, 4, 5, 6].map((face) => (
                  <div key={face} className={`dicefx-face dicefx-face-${face}${face === d.value ? ' is-up' : ''}`}>
                    {Array.from({ length: 9 }, (_, cell) => (
                      <span key={cell} className={PIPS[face].includes(cell) ? 'dicefx-pip' : undefined} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
            <div className="dicefx-ring" />
          </div>
          <div className="dicefx-tag">
            {/* Thrown together, just the numbers: there's no room for more. */}
            {dice.filter((o) => o.mine === d.mine).length === 1 && `${d.who} rolled `}
            <b>{d.value}</b>
          </div>
        </div>
      ))}
    </div>
  );
}
