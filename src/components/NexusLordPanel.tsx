import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CardInstance, PlayerId } from '../engine/types';
import { DraggableCard } from './DraggableCard';
import { DroppableZone } from './DroppableZone';
import { ZoneCorners } from './ZoneCorners';
import { zoneDropId } from './dnd';
import { useGameStore } from '../engine/store';
import { mulliganPending } from '../engine/reducer';
import { actionSkips, outOfActions } from '../engine/options';
import { otherPlayer } from '../engine/match';
import { useUIStore } from '../engine/uiStore';
import { Counter } from './Counter';
import { useFitScaleY } from './useFitScale';
import { buildNexusLordMenuItems } from './cardMenu';
import { lordDef } from '../engine/pending';
import { useBoardLayout } from './boardScale';
import { LordAura } from './LordAura';
import { LordZoom } from './LordZoom';
import { LordFlip, type LordFlipPhase } from './LordFlip';
import { SFX, hoverSoundFor, playSfx } from '../audio/sfx';
import { canDeclare } from '../engine/rules/combat';
import { startAttack } from './playCards';
import { useShownHealth } from './shown';

const { setActionSlot } = useUIStore.getState();

interface NexusLordPanelProps {
  player: PlayerId;
  card: CardInstance | undefined;
  viewer: PlayerId;
}

export function NexusLordPanel({ player, card, viewer }: NexusLordPanelProps) {
  const dispatch = useGameStore((s) => s.dispatch);
  const playerState = useGameStore((s) => s.state?.players[player]);
  // Combat being shown: as far as its blows have landed.
  const health = useShownHealth(player, playerState?.health);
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
  // They've taken their Action, and can still declare combat before it goes over.
  const acted = useGameStore((s) => !!s.state?.acted) && hasAction;
  const canAttack = useGameStore((s) => !!s.state && player === viewer && canDeclare(s.state, player));
  const fighting = useGameStore((s) => !!s.state?.combat);
  // Who passed without acting, if nothing has been done since: the other
  // player passing without acting too begins Concentrate.
  const passedOut = useGameStore((s) => s.state?.passedOut);
  // Shown as having nothing left to do this turn (options.ts): the Action
  // isn't passed to them any more, and the other player's next pass begins
  // Concentrate.
  const spent = useGameStore((s) => !!s.state?.noActions?.includes(player)) && !hasAction;
  const passEnds = useGameStore((s) => !!s.state && actionSkips(s.state, otherPlayer(player)));
  // "I can still act" waits for a fresh approach: the pass that shows you as
  // spent often leaves the pointer (or the focus) on this same button, and a
  // second click there isn't an objection.
  const onButton = useRef(false);
  const [canObject, setCanObject] = useState(false);
  useLayoutEffect(() => setCanObject(spent && player === viewer && !onButton.current), [spent, player, viewer]);
  const leaveButton = () => {
    onButton.current = false;
    if (spent && player === viewer) setCanObject(true);
  };
  // Your own, while you hold the Action: only you are told.
  const nothingLeft = useGameStore(
    (s) => player === viewer && s.state?.actionHolder === player && !s.state.leylineStep && !s.state.concentrate && outOfActions(s.state, player),
  );
  // The start-of-turn Leyline step: Decline stands in for Pass Action.
  const leylineDone = useGameStore((s) => s.state?.leylineStep?.done);
  const inLeylineStep = !!leylineDone;
  const choosingLeyline = inLeylineStep && !leylineDone.includes(player);
  // In Concentrate the turn ends once both players press New Turn.
  const readyForTurn = useGameStore((s) => !!s.state?.concentrate?.ready?.includes(player));
  const waitsForBoth = useGameStore((s) => !!s.state?.concentrate && s.state.mode !== 'goldfish');
  // Armaments (and Sigils) attached to the Lord ride on its card.
  const cards = useGameStore((s) => s.state?.cards);
  const attached = useMemo(
    () => (card && cards ? Object.values(cards).filter((c) => c.attachedTo === card.id).sort((a, b) => a.zoneIndex - b.zoneIndex) : []),
    [card, cards],
  );
  // The ascend/unascend flip lifts the card out of its slot (left empty
  // until it slams back down) — the hover zoom stays away meanwhile.
  const menuOpen = useUIStore((s) => s.lordMenu !== null || s.marks !== null);
  // An ability is being answered or finished (AbilityPrompt.tsx).
  const resolving = useGameStore((s) => !!s.state?.pending?.length);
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
            onClick={(e) => {
              e.preventDefault();
              // Its abilities (LordMenu.tsx). In the tutorial the Edict is done
              // by hand, by turning the Lord; a Lord whose card has changed since
              // the game learned it is too.
              const state = useGameStore.getState().state;
              if (state?.scripted) dispatch({ type: 'FLIP_CARD', player: viewer, cardId: card.id, isFlipped: !card.isFlipped });
              else if (player === viewer && lordDef(card)) useUIStore.getState().toggleLordMenu(player);
              else useUIStore.getState().openContextMenu(e.clientX, e.clientY, buildNexusLordMenuItems(card, viewer, dispatch));
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              useUIStore.getState().openContextMenu(e.clientX, e.clientY, buildNexusLordMenuItems(card, viewer, dispatch));
            }}
          />
          {attached.map((a, i) => (
            <DraggableCard
              key={a.id}
              card={a}
              size="sm"
              scale={s}
              className="attached-sigil card-land"
              style={{ position: 'absolute', top: -14 * s, right: (-14 - i * 14) * s, zIndex: 5 + i }}
              viewer={viewer}
            />
          ))}
          </LordAura>
        )}
        {card && <LordZoom card={card} suppressed={flipPhase !== null || menuOpen} />}
        {card && <LordFlip card={card} onPhase={setFlipPhase} />}
        <div className="nexus-lord-counters">
          <ZoneCorners className="zone-corners-tight" />
          <Counter label="Health" value={health ?? playerState.health} onIncrement={() => adjust('health', 1)} onDecrement={() => adjust('health', -1)} onSetExact={(v) => setExact('health', v)} />
          <Counter label="Focus" kind="focus" value={playerState.focus} onIncrement={() => adjust('focus', 1)} onDecrement={() => adjust('focus', -1)} onSetExact={(v) => setExact('focus', v)} />
        </div>
        {/* Combat's own buttons, in place of the ones below while it needs them (ActionSlot.tsx). */}
        {player === viewer && <div ref={setActionSlot} className="action-slot" />}
        {inLeylineStep ? (
          <button
            className={`pass-action-btn decline-leyline-btn${choosingLeyline && player === viewer ? ' pass-action-btn-active' : ''}${choosingLeyline ? '' : ' is-passed'}`}
            title={
              !choosingLeyline
                ? 'Done with the Leyline step'
                : player === viewer
                  ? 'Play no Leyline this turn'
                  : 'Choosing whether to play a Leyline'
            }
            disabled={player !== viewer || !choosingLeyline}
            onPointerOver={hoverSoundFor}
            onClick={() => {
              playSfx(SFX.passAction);
              dispatch({ type: 'DECLINE_LEYLINE', player: viewer, turn });
            }}
          >
            <DeclineIcon />
            <span>{!choosingLeyline ? 'Leyline Done' : player === viewer ? 'Decline' : 'Choosing…'}</span>
          </button>
        ) : (
        <div className="action-row">
        {canAttack && (
          <button
            type="button"
            className="pass-action-btn attack-btn"
            title="Declare combat: choose which creatures attack"
            onPointerOver={hoverSoundFor}
            onClick={() => {
              playSfx(SFX.click);
              const { state } = useGameStore.getState();
              if (state) startAttack(state, player);
            }}
          >
            <SwordsIcon />
            <span>Attack</span>
          </button>
        )}
        <button
          className={`pass-action-btn${hasAction ? ' pass-action-btn-active' : ''}${spent ? ' is-spent' : passedOut === player && !hasAction ? ' is-passed' : ''}${canObject ? ' can-object' : ''}${resolving || fighting ? ' is-held' : ''}`}
          title={
            choosingHands
              ? 'Waiting for opening hands to be kept'
              : resolving
              ? 'Finish the ability that’s resolving first'
              : concentrating
              ? 'Both players have passed: use Back Up to return to the Action Phase'
              : triggersPending
                ? 'Resolve the start-of-turn triggers first'
                : spent
                ? player === viewer
                  ? 'You have nothing left to play, attack with or activate this turn, so the other player keeps the Action. If you can still act, click here to say so'
                  : 'Nothing left to play, attack with or activate this turn: you keep the Action'
                : hasAction && passEnds
                ? 'The other player has no actions left this turn: passing begins Concentrate'
                : passedOut && passedOut !== player
                  ? 'The other player passed without acting: passing now without acting begins Concentrate'
                  : passedOut === player
                    ? 'Passed without acting: if the other player passes too, Concentrate begins; if they act, the Action comes back to you'
                    : 'Pass the Action to the other player — if both players pass in a row without acting, Concentrate begins'
          }
          disabled={choosingHands || resolving || fighting || concentrating || triggersPending || (spent && player !== viewer)}
          onPointerOver={hoverSoundFor}
          onPointerEnter={() => {
            onButton.current = true;
          }}
          onPointerLeave={leaveButton}
          onBlur={leaveButton}
          onClick={() => {
            if (spent && !canObject) return;
            playSfx(SFX.passAction);
            if (spent) dispatch({ type: 'STILL_ACTING', player, turn });
            else dispatch({ type: 'PASS_ACTION', player: viewer, from: actionHolder });
          }}
        >
          {spent ? <SpentIcon /> : <PassIcon />}
          {spent ? (
            <>
              <span className="spent-label">No Actions Left</span>
              {canObject && <span className="object-label">I Can Still Act</span>}
            </>
          ) : (
            <span>
              {passedOut === player && !hasAction
                ? 'Passed'
                : fighting && hasAction
                  ? 'In Combat'
                  : acted
                  ? 'End Action'
                  : canAttack && !passedOut && !passEnds
                    ? 'Pass'
                    : hasAction && (passedOut || passEnds)
                  ? // Half as wide beside Attack.
                    canAttack ? 'Concentrate' : 'Pass · Concentrate'
                  : nothingLeft
                    ? 'No Actions · Pass'
                    : 'Pass Action'}
            </span>
          )}
        </button>
        </div>
        )}
        {/* Global, not per-player — only shown on the viewer's own panel so
            it doesn't render twice (once per mirrored side). */}
        {player === viewer && turn !== undefined && (
          <button
            className={`new-turn-btn${readyForTurn ? ' is-ready' : ''}${resolving ? ' is-held' : ''}`}
            title={
              resolving ? 'Finish the ability that’s resolving first' :
              readyForTurn
                ? 'Waiting for the other player to press New Turn'
                : waitsForBoth
                  ? 'Ready for the next turn — it begins once both players have pressed New Turn'
                  : 'Advance the turn, hand Initiative to the other player, and ready all permanents'
            }
            onPointerOver={hoverSoundFor}
            disabled={choosingHands || resolving || fighting || readyForTurn || inLeylineStep}
            onClick={() => {
              playSfx(waitsForBoth ? SFX.passAction : SFX.newTurn);
              dispatch({ type: 'NEW_TURN', player: viewer, fromTurn: turn });
            }}
          >
            <HourglassIcon />
            <span>{readyForTurn ? 'Waiting…' : 'New Turn'}</span>
          </button>
        )}
        {/* The other panel holds New Turn's space, unseen, so both stacks are
            the same height and fit-scale alike — otherwise the opponent's
            Lord came out larger than yours. */}
        {player !== viewer && turn !== undefined && (
          <button
            className={`new-turn-btn new-turn-spacer${readyForTurn ? ' is-ready' : ''}`}
            type="button"
            tabIndex={-1}
            aria-hidden={!readyForTurn}
            title={readyForTurn ? 'Ready for the next turn' : undefined}
            disabled
          >
            <HourglassIcon />
            <span>{readyForTurn ? 'Ready' : 'New Turn'}</span>
          </button>
        )}
      </div>
    </DroppableZone>
  );
}

function SwordsIcon() {
  return (
    <svg className="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 4l11 11M4 4l1 4M4 4l4 1M13 17l4-4M16 16l4 4" />
      <path d="M20 4L9 15M20 4l-1 4M20 4l-4 1M11 17l-4-4M8 16l-4 4" />
    </svg>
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

/** An hourglass run out. */
function SpentIcon() {
  return (
    <svg className="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3h12M6 21h12" />
      <path d="M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9" />
      <path d="M8 19.5h8l-4-4z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function DeclineIcon() {
  return (
    <svg className="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <path d="M6.5 17.5l11-11" />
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
