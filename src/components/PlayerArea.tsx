import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlayerId } from '../engine/types';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { Hand } from './Hand';
import { LeylineRow } from './LeylineRow';
import { FieldZone } from './FieldZone';
import { PileZone } from './PileZone';
import { NexusLordPanel } from './NexusLordPanel';
import { useCardsInRevealWindow } from './revealState';
import { ConcentrateFx } from './ConcentrateFx';
import { ASCEND_COLORS, ascendKind } from './ascendPalette';
import { useShownHealth } from './shown';

interface PlayerAreaProps {
  player: PlayerId;
  isOpponent: boolean;
  /** Leyline ids that would be auto-exhausted to pay for the card currently
   * being dragged, if dropped right now — see Board.tsx. */
  pendingPaymentLeylineIds?: Set<string>;
}

export function PlayerArea({ player, isOpponent, pendingPaymentLeylineIds }: PlayerAreaProps) {
  const state = useGameStore((s) => s.state);
  const activeViewer = useUIStore((s) => s.activeViewer);
  const inRevealWindow = useCardsInRevealWindow(player);
  const cards = useMemo(() => (state ? Object.values(state.cards).filter((c) => c.owner === player) : []), [state, player]);

  if (!state) return null;

  const byZone = (zone: string) => cards.filter((c) => c.zone === zone);
  const lordCard = byZone('nexusLord')[0];
  const mulliganPending = state.players[player]?.mulligan === 'pending';
  // A revealed hand that's up in the revealed-hand window on this screen
  // (RevealedHandWindow.tsx) is shown there, not here.
  const handCards = mulliganPending ? [] : inRevealWindow ? byZone('hand').filter((c) => !inRevealWindow.has(c.id)) : byZone('hand');

  // mode:'hotseat' means two real players (currently only online matches
  // build this — see engine/initialState.ts buildInitialStateFromCardLists)
  // and only the active viewer's own hand is face up; goldfish is solo, p1
  // is always "you".
  const faceUp = state.mode === 'goldfish' ? player === 'p1' : player === activeViewer;

  // Two independent, simultaneously-visible flags — they can point at
  // different players at once (Initiative belongs to whoever started the
  // turn; the Action may have already passed via the manual Pass Action
  // button), so they get visually distinct treatments rather than sharing
  // one highlight class.
  const hasInitiative = state.initiative === player;
  const hasAction = state.actionHolder === player;
  const highlightClass = `${hasInitiative ? ' has-initiative' : ''}${hasAction ? ' has-action' : ''}`;
  // The Concentrate phase lights this half in its Lord's own colour.
  const lordKind = ascendKind(lordCard?.affinity);
  const concStyle = state.concentrate
    ? ({
        '--conc': lordKind ? ASCEND_COLORS[lordKind].glow : '#8fcaff',
        '--conc-hi': lordKind ? ASCEND_COLORS[lordKind].particles[2] : '#e8f4ff',
      } as React.CSSProperties)
    : undefined;

  return (
    <div className={`player-area${isOpponent ? ' player-area-opponent' : ''}${highlightClass}`} data-player={player} style={concStyle}>
      <ConcentrateFx />
      {/* Deck on its own row nearest the divider, Dustrealm and Banished
          side by side behind it — three full-size piles don't fit stacked
          in one half's height. */}
      <div className="pile-column">
        <div className="pile-row pile-row-deck">
          <PileZone player={player} zone="deck" cards={byZone('deck')} viewer={activeViewer} label="Deck" isOpponent={isOpponent} />
        </div>
        <div className="pile-row">
          <PileZone player={player} zone="dustrealm" cards={byZone('dustrealm')} viewer={activeViewer} label="Dustrealm" isOpponent={isOpponent} />
          <PileZone player={player} zone="banished" cards={byZone('banished')} viewer={activeViewer} label="Banished" isOpponent={isOpponent} />
        </div>
      </div>

      <div className="main-column">
        <div className="field-row">
          <FieldZone player={player} cards={byZone('field')} viewer={activeViewer} isOpponent={isOpponent} />
        </div>
        <div className="leyline-row-wrap">
          <LeylineRow
            player={player}
            cards={byZone('leylineRow')}
            viewer={activeViewer}
            isOpponent={isOpponent}
            pendingPaymentLeylineIds={pendingPaymentLeylineIds}
          />
        </div>
        <div className="hand-row">
          {/* While this player is choosing their opening hand, those cards are
              in the mulligan window (MulliganWindow.tsx), not on the board. */}
          <Hand player={player} cards={handCards} faceUp={faceUp} viewer={activeViewer} isOpponent={isOpponent} />
        </div>
      </div>

      <div className="lord-column">
        <NexusLordPanel player={player} card={lordCard} viewer={activeViewer} />
      </div>
      <HealthPulse player={player} health={state.players[player]?.health} />
    </div>
  );
}

/** A red (wounded) or green (healed) glow pulses in from this half's edges whenever its player's Health changes. */
function HealthPulse({ player, health: real }: { player: PlayerId; health: number | undefined }) {
  const health = useShownHealth(player, real);
  const prevRef = useRef(health);
  const [pulse, setPulse] = useState<{ id: number; dir: 'up' | 'down' } | null>(null);
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = health;
    if (prev === undefined || health === undefined || prev === health) return;
    setPulse({ id: Date.now(), dir: health > prev ? 'up' : 'down' });
  }, [health]);
  useEffect(() => {
    if (!pulse) return;
    const t = window.setTimeout(() => setPulse((cur) => (cur?.id === pulse.id ? null : cur)), 950);
    return () => window.clearTimeout(t);
  }, [pulse]);
  return pulse ? <div key={pulse.id} className={`health-pulse health-pulse-${pulse.dir}`} aria-hidden="true" /> : null;
}
