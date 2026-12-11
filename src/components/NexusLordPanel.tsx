import { useState } from 'react';
import type { CardInstance, PlayerId } from '../engine/types';
import { DraggableCard } from './DraggableCard';
import { DroppableZone } from './DroppableZone';
import { ZoneCorners } from './ZoneCorners';
import { zoneDropId } from './dnd';
import { useGameStore } from '../engine/store';
import { mulliganPending } from '../engine/reducer';
import { useUIStore } from '../engine/uiStore';
import { Counter } from './Counter';
import { useFitScaleY } from './useFitScale';
import { buildNexusLordMenuItems } from './cardMenu';
import { useBoardLayout } from './boardScale';
import { LordAura } from './LordAura';
import { LordZoom } from './LordZoom';
import { LordFlip, type LordFlipPhase } from './LordFlip';
import { SFX, hoverSoundFor, playSfx } from '../audio/sfx';

interface NexusLordPanelProps {
  player: PlayerId;
  card: CardInstance | undefined;
  viewer: PlayerId;
}

export function NexusLordPanel({ player, card, viewer }: NexusLordPanelProps) {
  const dispatch = useGameStore((s) => s.dispatch);
  const playerState = useGameStore((s) => s.state?.players[player]);
  const actionHolder = useGameStore((s) => s.state?.actionHolder);
  const hasAction = actionHolder === player;
  const turn = useGameStore((s) => s.state?.turn);
  const initiative = useGameStore((s) => s.state?.initiative);
  // Passing is over once the board is in Concentrate (Back Up returns to it).
  const concentrating = useGameStore((s) => !!s.state?.concentrate);
  // The Action Phase waits for the start-of-turn triggers (TurnTriggers.tsx).
  const triggersPending = useGameStore((s) => !!s.state?.turnTriggers?.length);
  // Nor can the game move on while an opening hand is still being chosen.
  const choosingHands = useGameStore((s) => !!s.state && mulliganPending(s.state));
  // The ascend/unascend flip lifts the card out of its slot (left empty
  // until it slams back down) — the hover zoom stays away meanwhile.
  const [flipPhase, setFlipPhase] = useState<LordFlipPhase>(null);
  // Shrinks the whole name/card/counters/buttons stack (via CSS scale) to
  // fit .lord-column's actual height on a shorter viewport — .lord-column
  // is already scrollable as a fallback, but with its scrollbar hidden that
  // read as "New Turn is just gone" rather than "scroll to find it".
  const { s } = useBoardLayout();
  const { contentRef, scale } = useFitScaleY<HTMLDivElement>([playerState?.health, playerState?.focus, hasAction, turn, initiative, s, card?.isFlipped]);
  if (!playerState) return null;

  const adjust = (counter: 'health' | 'focus', delta: number) =>
    dispatch({ type: 'ADJUST_PLAYER_COUNTER', player: viewer, targetPlayer: player, counter, delta });
  const setExact = (counter: 'health' | 'focus', value: number) =>
    dispatch({ type: 'SET_PLAYER_COUNTER', player: viewer, targetPlayer: player, counter, value });

  return (
    <DroppableZone
      id={zoneDropId(player, 'nexusLord')}
      className={`nexus-lord-panel${flipPhase ? ` is-lord-${flipPhase}` : ''}`}
    >
      <div
        ref={contentRef}
        className="nexus-lord-panel-inner"
        style={scale !== 1 ? { transform: `scale(${scale})` } : undefined}
      >
        <div className="nexus-lord-name">
          {playerState.name}
          {card?.isFlipped && <span className="nexus-lord-ascended-tag">Ascended</span>}
        </div>
        {card && (
          <LordAura affinity={card.affinity} exhausted={card.exhausted} ascended={card.isFlipped}>
          <DraggableCard
            card={card}
            size="lg"
            scale={s}
            dropTarget
            arrowButton
            onClick={(e) => {
              e.preventDefault();
              dispatch({ type: 'FLIP_CARD', player: viewer, cardId: card.id, isFlipped: !card.isFlipped });
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              useUIStore.getState().openContextMenu(e.clientX, e.clientY, buildNexusLordMenuItems(card, viewer, dispatch));
            }}
          />
          </LordAura>
        )}
        {card && <LordZoom card={card} suppressed={flipPhase !== null} />}
        {card && <LordFlip card={card} onPhase={setFlipPhase} />}
        <div className="nexus-lord-counters">
          <ZoneCorners className="zone-corners-tight" />
          <Counter label="Health" value={playerState.health} onIncrement={() => adjust('health', 1)} onDecrement={() => adjust('health', -1)} onSetExact={(v) => setExact('health', v)} />
          <Counter label="Focus" kind="focus" value={playerState.focus} onIncrement={() => adjust('focus', 1)} onDecrement={() => adjust('focus', -1)} onSetExact={(v) => setExact('focus', v)} />
        </div>
        <button
          className={`pass-action-btn${hasAction ? ' pass-action-btn-active' : ''}`}
          title={
            choosingHands
              ? 'Waiting for opening hands to be kept'
              : concentrating
              ? 'Both players have passed: use Back Up to return to the Action Phase'
              : triggersPending
                ? 'Resolve the start-of-turn triggers first'
                : 'Pass the Action to the other player'
          }
          disabled={choosingHands || concentrating || triggersPending}
          onPointerOver={hoverSoundFor}
          onClick={() => {
            playSfx(SFX.passAction);
            dispatch({ type: 'PASS_ACTION', player: viewer, from: actionHolder });
          }}
        >
          <PassIcon />
          <span>Pass Action</span>
        </button>
        {/* Global, not per-player — only shown on the viewer's own panel so
            it doesn't render twice (once per mirrored side). */}
        {player === viewer && turn !== undefined && (
          <button
            className="new-turn-btn"
            title="Advance the turn, hand Initiative to the other player, and ready all permanents"
            onPointerOver={hoverSoundFor}
            disabled={choosingHands}
            onClick={() => {
              playSfx(SFX.newTurn);
              dispatch({ type: 'NEW_TURN', player: viewer, fromTurn: turn });
            }}
          >
            <HourglassIcon />
            <span>New Turn</span>
          </button>
        )}
        {/* The other panel holds New Turn's space, unseen, so both stacks are
            the same height and fit-scale alike — otherwise the opponent's
            Lord came out larger than yours. */}
        {player !== viewer && turn !== undefined && (
          <button className="new-turn-btn new-turn-spacer" type="button" tabIndex={-1} aria-hidden="true" disabled>
            <HourglassIcon />
            <span>New Turn</span>
          </button>
        )}
      </div>
    </DroppableZone>
  );
}

function PassIcon() {
  return (
    <svg className="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h14M14 4l4 4-4 4" />
      <path d="M20 16H6M10 12l-4 4 4 4" />
    </svg>
  );
}

function HourglassIcon() {
  return (
    <svg className="btn-icon btn-icon-hourglass" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3h12M6 21h12" />
      <path d="M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9" />
      <path d="M9.5 18.5h5l-2.5-2z" fill="currentColor" stroke="none" />
    </svg>
  );
}
