import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CardInstance, PlayerId } from '../engine/types';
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

// Every action makes a new game state, but most change a card or two, or none
// (a chat message). A zone is only redrawn when its own cards have changed, or
// something it looks at itself has.
const Zones = { Hand: memo(Hand), Leylines: memo(LeylineRow), Field: memo(FieldZone), Pile: memo(PileZone), Lord: memo(NexusLordPanel) };

/** The same array as last time, for as long as it holds the same cards. */
function useSameCards(cards: CardInstance[]): CardInstance[] {
  const last = useRef(cards);
  return useMemo(() => {
    const was = last.current;
    if (was.length === cards.length && was.every((c, i) => c === cards[i])) return was;
    last.current = cards;
    return cards;
  }, [cards]);
}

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

  const mulliganPending = state?.players[player]?.mulligan === 'pending';
  const zones = useMemo(() => {
    const byZone = (zone: string) => cards.filter((c) => c.zone === zone);
    const hand = byZone('hand');
    return {
      deck: byZone('deck'),
      dustrealm: byZone('dustrealm'),
      banished: byZone('banished'),
      field: byZone('field'),
      leylines: byZone('leylineRow'),
      lord: byZone('nexusLord')[0] as CardInstance | undefined,
      // A revealed hand that's up in the revealed-hand window on this screen
      // (RevealedHandWindow.tsx) is shown there, not here.
      hand: mulliganPending ? [] : inRevealWindow ? hand.filter((c) => !inRevealWindow.has(c.id)) : hand,
    };
  }, [cards, mulliganPending, inRevealWindow]);
  const deck = useSameCards(zones.deck);
  const dustrealm = useSameCards(zones.dustrealm);
  const banished = useSameCards(zones.banished);
  const field = useSameCards(zones.field);
  const leylines = useSameCards(zones.leylines);
  const handCards = useSameCards(zones.hand);
  const lordCard = zones.lord;

  if (!state) return null;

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
          <Zones.Pile player={player} zone="deck" cards={deck} viewer={activeViewer} label="Deck" isOpponent={isOpponent} />
        </div>
        <div className="pile-row">
          <Zones.Pile player={player} zone="dustrealm" cards={dustrealm} viewer={activeViewer} label="Dustrealm" isOpponent={isOpponent} />
          <Zones.Pile player={player} zone="banished" cards={banished} viewer={activeViewer} label="Banished" isOpponent={isOpponent} />
        </div>
      </div>

      <div className="main-column">
        <div className="field-row">
          <Zones.Field player={player} cards={field} viewer={activeViewer} isOpponent={isOpponent} />
        </div>
        <div className="leyline-row-wrap">
          <Zones.Leylines
            player={player}
            cards={leylines}
            viewer={activeViewer}
            isOpponent={isOpponent}
            pendingPaymentLeylineIds={pendingPaymentLeylineIds}
          />
        </div>
        <div className="hand-row">
          {/* While this player is choosing their opening hand, those cards are
              in the mulligan window (MulliganWindow.tsx), not on the board. */}
          <Zones.Hand player={player} cards={handCards} faceUp={faceUp} viewer={activeViewer} isOpponent={isOpponent} />
        </div>
      </div>

      <div className="lord-column">
        <Zones.Lord player={player} card={lordCard} viewer={activeViewer} />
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
