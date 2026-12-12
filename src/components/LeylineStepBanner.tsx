import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { SEATS, hasLeylineInHand } from '../engine/leylineStep';
import type { PlayerId } from '../engine/types';

// The start-of-turn Leyline step's sign on the board's divider (see
// engine/leylineStep.ts): what to do, and who's still choosing. The Decline
// button itself sits on each player's own side, in place of Pass Action
// (NexusLordPanel.tsx).

export function LeylineStepBanner() {
  const done = useGameStore((s) => s.state?.leylineStep?.done);
  const players = useGameStore((s) => s.state?.players);
  const viewer = useUIStore((s) => s.activeViewer);
  const canPlay = useGameStore((s) => !!s.state && hasLeylineInHand(s.state, viewer));
  if (!done) return null;

  const name = (p: PlayerId) => (p === viewer ? 'You' : (players?.[p]?.name ?? 'Opponent'));
  const choosing = SEATS.filter((p) => !done.includes(p));
  const mine = choosing.includes(viewer);
  const others = choosing.filter((p) => p !== viewer);

  return (
    <div className="leyline-step-banner" role="status" aria-label="Leyline step">
      <div className="leyline-step-plate">
        <span className="leyline-step-title">Leyline Step</span>
        <span className="leyline-step-hint">
          {mine && !canPlay
            ? 'You have no Leyline to play — press Decline'
            : mine
              ? 'Play a glowing Leyline from your hand into your Leyline Row, or Decline'
              : `Waiting for ${others.map(name).join(' and ')} to play a Leyline or decline…`}
        </span>
        {mine && others.length > 0 && <span className="leyline-step-next">{others.map(name).join(' and ')} also choosing</span>}
      </div>
    </div>
  );
}
