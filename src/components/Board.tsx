import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from './ErrorBoundary';
import { DndContext, DragOverlay, PointerSensor, getClientRect, useSensor, useSensors } from '@dnd-kit/core';
import type { MeasuringConfiguration, DragEndEvent, DragOverEvent, DragStartEvent, Modifier } from '@dnd-kit/core';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { PlayerArea } from './PlayerArea';
import { ChantsZone } from './ChantsZone';
import { useAfterFx } from './landFlight';
import { Sidebar } from './Sidebar';
import { ZoneOverlay } from './ZoneOverlay';
import { seesDeckCardFace } from './deckView';
import { TurnTriggers } from './TurnTriggers';
import { ContextMenu } from './ContextMenu';
import { PeekOverlay } from './PeekOverlay';
import { PreviewPane } from './PreviewPane';
import { SettingsModal } from './SettingsModal';
import { TokenPickerOverlay } from './TokenPickerOverlay';
import { CardView, type CardSize } from './CardView';
import { ArrowLayer } from './ArrowLayer';
import { InitiativeIndicator } from './InitiativeIndicator';
import { ConcentrateBanner } from './ConcentrateBanner';
import { LeylineStepBanner } from './LeylineStepBanner';
import { ConcentrateOrbs } from './ConcentrateOrbs';
import { ConcentrateAmbience } from './ConcentrateAmbience';
import { TurnFx } from './TurnFx';
import { AbilityPrompt } from './AbilityPrompt';
import { LordMenu } from './LordMenu';
import { AbilityMenu } from './AbilityMenu';
import { CombatBar, LastBreath } from './CombatBar';
import { CombatFx } from './CombatFx';
import { Notice } from './Notice';
import { dropCard } from './playCards';
import { leylinesFor } from '../engine/boardOps';
import { castProblem } from '../engine/rules/cast';
import { MulliganStatus, MulliganWindow } from './MulliganWindow';
import { NetBanner } from './NetStatus';
import { DiceFx } from './DiceFx';
import { MatchFlow } from './MatchFlow';
import { GAME_TRACKS, useMusicPlaylist } from '../audio/music';
import { SFX, playSfx, preloadSfx } from '../audio/sfx';
import { GAME_VOLUME } from '../audio/volume';
import { useLordMatchVoice } from '../audio/voices';
import { RevealedHandWindow, RevealStatus } from './RevealedHandWindow';
import { buildBoardMenuItems } from './cardMenu';
import { AscendedField } from './AscendedField';
import { watchEffects } from '../effects';
import { cardAwareCollisionDetection, parseCardTargetId, parseZoneDropId, zoneDropId } from './dnd';
import { BoardLayoutContext, DEFAULT_BOARD_LAYOUT, boardLayoutCssVars, computeBoardLayout, type BoardLayout } from './boardScale';
import type { CardInstance, GameState, PlayerId } from '../engine/types';
import { HeldCard, held, pickUp } from './heldCard';
import { isAttachment } from '../engine/keywords';
import type { ActionInput } from '../engine/actions';

// A rubber-band selection needs a small movement threshold before it counts
// as a drag rather than a plain click — otherwise every click-to-deselect
// would also flash an empty selection box for one frame.
const MARQUEE_THRESHOLD = 4;

// Chants don't sit on the board — "playing" one means putting it on the
// stack (see ChantsZone.tsx), on the board's centre line. Any drop that would land a
// Chant on the field or Leyline row, whether on the zone or on a card in
// it, goes to the stack instead.
const PLAY_ZONES = new Set(['field', 'leylineRow']);
function isChantBeingPlayed(type: string, toZone: string): boolean {
  return type === 'Chant' && PLAY_ZONES.has(toZone);
}

// Shared by both the normal single-card drop (attach allowed) and the
// group-drag loop below (attach disabled — there's no sensible single
// target for N enchantments landing on one card at once, so a group drop
// always just moves every selected card into the target's zone instead).
function moveOneCard(
  dispatch: (action: ActionInput) => void,
  state: GameState,
  activeViewer: PlayerId,
  cardId: string,
  overId: string,
  allowAttach: boolean,
) {
  const card = state.cards[cardId];
  if (!card) return;

  const cardTarget = parseCardTargetId(overId);
  if (cardTarget && cardTarget !== cardId) {
    const target = state.cards[cardTarget];
    if (!target) return;
    if (allowAttach && isAttachment(card) && (target.zone === 'field' || target.zone === 'nexusLord')) {
      dispatch({ type: 'ATTACH_CARD', player: activeViewer, cardId, toCardId: cardTarget });
    } else if (isChantBeingPlayed(card.type, target.zone)) {
      dispatch({ type: 'MOVE_CARD', player: activeViewer, cardId, toZone: 'chants', toOwner: card.owner });
    } else {
      const toOwner = card.zone === 'chants' ? card.owner : target.owner;
      dispatch({ type: 'MOVE_CARD', player: activeViewer, cardId, toZone: target.zone, toOwner });
    }
    return;
  }

  const zoneTarget = parseZoneDropId(overId);
  if (!zoneTarget) return;
  // Dragged out of the hand and brought back: it just stays where it was.
  if (card.zone === 'hand' && zoneTarget.zone === 'hand' && zoneTarget.player === card.owner) return;
  const toZone = (isChantBeingPlayed(card.type, zoneTarget.zone) ? 'chants' : zoneTarget.zone) as typeof card.zone;
  const toOwner = toZone === 'chants' || card.zone === 'chants' ? card.owner : (zoneTarget.player as PlayerId);
  dispatch({ type: 'MOVE_CARD', player: activeViewer, cardId, toZone, toOwner });
}

// Hoisted so the options object is referentially stable across renders —
// otherwise useSensor/useSensors produce a new array every render, which
// makes dnd-kit tear down and re-attach its active sensor mid-drag.
const POINTER_ACTIVATION_CONSTRAINT = { distance: 4 };

// Referentially stable empty set so the pending-payment useMemo below
// doesn't hand out a new object identity on every render when there's
// nothing to preview.
const EMPTY_LEYLINE_ID_SET = new Set<string>();

// By default dnd-kit keeps whatever offset existed between the cursor and
// the card at the moment you grabbed it — e.g. grab the card's bottom-left
// corner and it stays glued to the bottom-left of the cursor for the whole
// drag. Hand cards overlap their neighbors, so you're often forced to grab
// a card from a thin sliver near its edge rather than its center, which
// made the dragged card feel like it was trailing off to the side instead
// of following the cursor. This re-centers the overlay on the cursor
// regardless of where within the card the drag started. It only affects
// the DragOverlay's own rendering (applied via its `modifiers` prop below,
// not DndContext's) — collision/drop-target detection still uses the raw
// pointer position via cardAwareCollisionDetection, so this is purely
// visual and doesn't change what a drag actually targets.
const startRects = new WeakMap<Event, { left: number; top: number }>();
const centerOverlayOnCursor: Modifier = ({ transform, activatorEvent, activeNodeRect, overlayNodeRect }) => {
  // PointerEvent extends MouseEvent, so this covers both. Note: this uses
  // activeNodeRect (the static rect measured once at drag start), not
  // draggingNodeRect — the latter is `initial rect + transform`, i.e. it
  // already moves with the drag, so using it here would double-count the
  // pointer's movement and fight the transform instead of correcting it.
  if (!activeNodeRect || !overlayNodeRect || !(activatorEvent instanceof MouseEvent)) {
    return transform;
  }
  // The rect the drag began with, which is where dnd-kit puts the overlay. It
  // measures the card's own node again whenever something is added to the page
  // (a card being drawn flies in on one), and a hand card's place moves about
  // while it's held: using the new rect made the held card jump.
  const start = startRects.get(activatorEvent) ?? activeNodeRect;
  startRects.set(activatorEvent, start);
  const grabOffsetX = activatorEvent.clientX - start.left;
  const grabOffsetY = activatorEvent.clientY - start.top;
  return {
    ...transform,
    x: transform.x + grabOffsetX - overlayNodeRect.width / 2,
    y: transform.y + grabOffsetY - overlayNodeRect.height / 2,
  };
};
/**
 * Where things can be dropped, as they're drawn. Left to itself dnd-kit undoes
 * each one's own transform first, which turned every card that is turned — an
 * exhausted one, or any of the opponent's — inside out, so nothing could be
 * dropped on it.
 */
const MEASURING: MeasuringConfiguration = { droppable: { measure: (el) => getClientRect(el) } };
const DRAG_OVERLAY_MODIFIERS = [centerOverlayOnCursor];

/** Where a card counts as in play, for the enter-play swoosh. */
const IN_PLAY = new Set<string | undefined>(['field', 'leylineRow']);

/** The shortest gap between two card-hover sounds. */
const CARD_HOVER_GAP_MS = 80;

export function Board() {
  // The game's music: a random track from GAME_TRACKS, then another random
  // one each time a track ends. On a match's first game it starts once the
  // VS screen's intro has played out (VsScreen.tsx holds it). It sits at
  // under half the shared game volume, behind the play.
  useMusicPlaylist(GAME_TRACKS, GAME_VOLUME * 0.45);
  useEffect(() => watchEffects(), []);
  const state = useGameStore((s) => s.state);
  const concentrating = useAfterFx(!!state?.concentrate);
  const dispatch = useGameStore((s) => s.dispatch);
  const activeViewer = useUIStore((s) => s.activeViewer);
  // The viewer's Nexus Lord speaks as the match begins (game 1, once their
  // opening hand is settled).
  useLordMatchVoice(state, activeViewer);
  const expandedZone = useUIStore((s) => s.expandedZone);
  // A small activation distance keeps plain clicks (tap/untap) from being
  // swallowed as accidental drags.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: POINTER_ACTIVATION_CONSTRAINT }));

  // Drives the DragOverlay clone (see render below) and a body-level class
  // that mutes the hand card hover pop-out while any drag is in flight.
  // groupCount is only set when the grabbed card is part of a multi-card
  // selection — it drives the "+N" badge on the overlay so a group drag
  // reads differently from a normal single-card one.
  const [activeDrag, setActiveDrag] = useState<{ cardId: string; size?: CardSize; scale?: number; flipped180?: boolean; groupCount?: number } | null>(null);

  // Still over the hand it came from: being rearranged, not played.
  const [inHand, setInHand] = useState(false);

  // Board-wide scale (see boardScale.ts): measured from the play surface,
  // which is everything left of the Chants/sidebar columns, split into two
  // halves by the 3px divider. Re-measured on resize so the whole board
  // tracks the window.
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<BoardLayout>(DEFAULT_BOARD_LAYOUT);
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const measure = () => {
      const next = computeBoardLayout(el.clientWidth, (el.clientHeight - 3) / 2);
      setLayout((prev) => (Math.abs(prev.s - next.s) < 0.002 && Math.abs(prev.halfH - next.halfH) < 1 && Math.abs(prev.halfW - next.halfW) < 1 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // The card-hover flick when a card is grabbed, and again when it's let
  // go (dropped anywhere, or the drag cancelled). Not for a card taken from a
  // hand, nor when it's put back: shuffling them, only the cards passed sound
  // (Hand.tsx), or it's too busy. Holds the grabbed card's id.
  // A drop that puts a card into play swooshes instead, and one onto the
  // Chants stack sparkles (see handleDragEnd).
  const holdingCard = useRef<string | null>(null);
  const fromHand = useRef(false);
  /** The card just put back in the hand: the mouse is already on it, so it makes no hover sound until it's been left. */
  const justPut = useRef<string | null>(null);
  useEffect(() => {
    preloadSfx(SFX.enterPlay);
  }, []);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const data = event.active.data.current as { cardId?: string; fromZone?: string; fromOwner?: string; size?: CardSize; scale?: number; flipped180?: boolean } | undefined;
    if (!data?.cardId) return;
    const e = event.activatorEvent;
    held.now = null;
    setInHand(data.fromZone === 'hand');
    if (data.fromZone === 'hand' && data.fromOwner && !data.flipped180 && e instanceof MouseEvent) pickUp(data.cardId, data.fromOwner, { x: e.clientX, y: e.clientY });
    holdingCard.current = data.cardId;
    fromHand.current = data.fromZone === 'hand';
    if (!fromHand.current) playSfx(SFX.cardHover);
    const selected = useUIStore.getState().selectedCardIds;
    const groupCount = selected.has(data.cardId) && selected.size > 1 ? selected.size : undefined;
    setActiveDrag({ cardId: data.cardId, size: data.size, scale: data.scale, flipped180: data.flipped180, groupCount });
  }, []);
  const handleDragOver = useCallback(({ active, over }: DragOverEvent) => {
    const data = active.data.current as { fromZone?: string; fromOwner?: string } | undefined;
    setInHand(data?.fromZone === 'hand' && !!data.fromOwner && over?.id === zoneDropId(data.fromOwner, 'hand'));
  }, []);
  const clearActiveDrag = useCallback(() => {
    setActiveDrag(null);
    if (holdingCard.current) {
      const zone = useGameStore.getState().state?.cards[holdingCard.current]?.zone;
      justPut.current = zone === 'hand' ? holdingCard.current : null;
      holdingCard.current = null;
      if (!fromHand.current || zone !== 'hand') playSfx(SFX.cardHover);
    }
  }, []);

  // Authoritative hover detection: ask the browser what's actually painted
  // at the cursor on every move, rather than relying on per-card
  // onMouseEnter/onMouseLeave. Cards in the hand overlap and rescale on
  // hover, and enter/leave events on those overlapping elements can fire
  // out of order or miss each other entirely — elementFromPoint always
  // reflects the real, current stacking/transform state, so it can't lose
  // track of which card is under the pointer even when an enlarged
  // neighbor is covering part of it.
  //
  // Moving onto a card also plays a soft card flick (a hand's cards have
  // their own): mouse only, not while
  // a button is held (dragging), and at most one every CARD_HOVER_GAP_MS
  // so sweeping across a fanned hand doesn't rattle.
  useEffect(() => {
    preloadSfx(SFX.cardHover);
    preloadSfx(SFX.handHover);
    let lastId: string | null = null;
    let lastSound = 0;
    const onMove = (e: PointerEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const cardEl = el instanceof Element ? el.closest('[data-card-id]') : null;
      const id = cardEl ? cardEl.getAttribute('data-card-id') : null;
      if (id !== lastId) {
        lastId = id;
        useUIStore.getState().setHoveredCard(id);
        const now = performance.now();
        const resting = !!id && id === justPut.current;
        if (id && e.buttons === 0) justPut.current = null;
        if (id && !resting && e.pointerType === 'mouse' && e.buttons === 0 && now - lastSound >= CARD_HOVER_GAP_MS) {
          lastSound = now;
          playSfx(cardEl?.closest('[data-hand-slot]') ? SFX.handHover : SFX.cardHover, e.clientX);
        }
      }
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  // Rubber-band multi-select: click-drag across empty board space to select
  // every card the box passes over, so a single drag afterward can move the
  // whole group at once (see handleDragEnd below). Only rendered once the
  // drag has moved past MARQUEE_THRESHOLD, so a plain click (which should
  // just deselect, see onPointerDown) never flashes an empty box.
  const [marqueeBox, setMarqueeBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  useEffect(() => {
    const drag = { active: false, startX: 0, startY: 0 };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Element | null;
      const cardEl = target?.closest('[data-card-id]');
      const cardId = cardEl?.getAttribute('data-card-id') ?? null;
      const store = useUIStore.getState();

      // Grabbing an already-selected card keeps the selection intact so the
      // drag that follows can carry the whole group — everything else
      // (an unselected card, a button, empty space) counts as "elsewhere"
      // and clears it, per the deselect-on-click-outside behavior.
      if (cardId && store.selectedCardIds.has(cardId)) return;
      if (store.selectedCardIds.size > 0) store.clearSelectedCards();

      // Only empty board/chants background starts a marquee — not cards
      // (dnd-kit owns those drags) and not buttons/inputs/etc.
      if (target?.closest('[data-card-id], button, input, textarea, select, a')) return;
      if (!target?.closest('.board-play-surface')) return;

      drag.active = true;
      drag.startX = e.clientX;
      drag.startY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!drag.active) return;
      setMarqueeBox({
        x: Math.min(drag.startX, e.clientX),
        y: Math.min(drag.startY, e.clientY),
        w: Math.abs(e.clientX - drag.startX),
        h: Math.abs(e.clientY - drag.startY),
      });
    };

    const onPointerUp = () => {
      if (!drag.active) return;
      drag.active = false;
      setMarqueeBox((box) => {
        if (box && (box.w > MARQUEE_THRESHOLD || box.h > MARQUEE_THRESHOLD)) {
          const right = box.x + box.w;
          const bottom = box.y + box.h;
          // Excludes the floating hover-preview clone and any modal overlay
          // content — those carry the same data-card-id as the real card
          // sitting in its zone, and shouldn't be double-counted or
          // selectable through a backdrop.
          const hitIds = Array.from(document.querySelectorAll('[data-card-id]'))
            .filter((el) => !el.closest('.hover-preview, .zone-overlay-backdrop, .peek-overlay, .drag-overlay-card, .context-menu'))
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.left < right && r.right > box.x && r.top < bottom && r.bottom > box.y;
            })
            .map((el) => el.getAttribute('data-card-id'))
            .filter((id): id is string => !!id);
          if (hitIds.length > 0) useUIStore.getState().setSelectedCardIds(hitIds);
        }
        return null;
      });
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  // dnd-kit tears down and re-attaches its sensor whenever the onDragEnd
  // reference changes, which breaks an in-progress drag if the callback is
  // recreated on every render. Read the latest values from a ref instead so
  // the callback identity stays stable for the life of the DndContext.
  const latest = useRef<{ state: GameState | null; activeViewer: PlayerId }>({ state, activeViewer });
  useEffect(() => {
    latest.current = { state, activeViewer };
  }, [state, activeViewer]);

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    const { state, activeViewer } = latest.current;
    if (!over || !state) return;
    const cardId = (active.data.current as { cardId?: string } | undefined)?.cardId;
    if (!cardId) return;

    const overId = String(over.id);
    const selected = useUIStore.getState().selectedCardIds;
    const moving = selected.has(cardId) && selected.size > 1 ? [...selected] : [cardId];
    // Did the drop put a card into play? The swoosh then stands in for the
    // release slide (clearActiveDrag runs right after this).
    const wasInPlay = new Map(moving.map((id) => [id, IN_PLAY.has(state.cards[id]?.zone)]));
    const swooshIfEnteredPlay = () => {
      const after = useGameStore.getState().state?.cards;
      // A Chant played has its own sound (ChantsZone.tsx), also in its place.
      if (moving.some((id) => state.cards[id]?.zone !== 'chants' && after?.[id]?.zone === 'chants')) holdingCard.current = null;
      if (!after || !moving.some((id) => !wasInPlay.get(id) && IN_PLAY.has(after[id]?.zone))) return;
      holdingCard.current = null;
      playSfx(SFX.enterPlay);
    };
    if (selected.has(cardId) && selected.size > 1) {
      // Group drag — the grabbed card was part of a multi-select, so every
      // selected card rides along to the same drop target. Attaching (e.g.
      // an Enchantment onto a creature) doesn't make sense for a whole
      // group at once, so this always resolves to a plain zone move (see
      // moveOneCard's allowAttach flag).
      selected.forEach((id) => moveOneCard(dispatch, state, activeViewer, id, overId, false));
      useUIStore.getState().clearSelectedCards();
      swooshIfEnteredPlay();
      return;
    }

    const byHand = () => moveOneCard(dispatch, useGameStore.getState().state ?? state, activeViewer, cardId, overId, true);
    // The rules take it from there (playCards.ts), or it's moved by hand.
    if (!dropCard(state, activeViewer, cardId, overId, dispatch, byHand)) byHand();
    swooshIfEnteredPlay();
  }, [dispatch]);

  const activeCard = activeDrag && state ? state.cards[activeDrag.cardId] : null;
  // A card dragged out of your own deck window (ZoneOverlay) or a peek is one
  // you were looking at face up: it stays face up on its way to the board.
  // (Dragged straight off the deck pile, it stays a card back.)
  const draggingSeenDeckCard = !!activeCard && seesDeckCardFace(activeCard, activeViewer, expandedZone, useUIStore.getState().peek);

  // Live preview of which Leylines would be auto-exhausted to pay for the
  // card currently being dragged, if dropped right now — same selection
  // logic as the reducer's actual on-drop payment (see reducer.ts's
  // MOVE_CARD case), computed here read-only against plain state instead of
  // an immer draft. Must run unconditionally (before the `!state` early
  // return below) since it's a hook.
  const pendingPaymentLeylineIds = useMemo(() => {
    if (!state || !activeCard || inHand || activeCard.zone !== 'hand' || typeof activeCard.cost !== 'number' || activeCard.cost <= 0) {
      return EMPTY_LEYLINE_ID_SET;
    }
    // What it really costs, cast now (engine/rules/costs.ts), and the Leylines
    // the reducer would take it from: the highlight never lies about either.
    const cost = state.scripted ? activeCard.cost : (castProblem(state, activeCard.owner, activeCard).way?.resonance ?? activeCard.cost);
    return new Set(leylinesFor(state, activeCard.owner, cost).leylines.map((c) => c.id));
  }, [state, activeCard, inHand]);

  if (!state) return null;

  const overlayCard = (card: CardInstance) => (
    <CardView
      card={card}
      size={activeDrag?.size ?? 'md'}
      scale={activeDrag?.scale}
      flipped180={activeDrag?.flipped180}
      faceDown={draggingSeenDeckCard ? false : undefined}
      className="drag-overlay-card"
    />
  );

  const bottomPlayer: PlayerId = activeViewer;
  const topPlayer: PlayerId = activeViewer === 'p1' ? 'p2' : 'p1';

  // Right-click anywhere on the board that isn't a card (cards, the deck and
  // counters open their own menus and mark the event handled; the Dustrealm
  // and Banished piles are left alone): the everyday actions for whichever
  // half was clicked.
  const onBoardContextMenu = (e: React.MouseEvent) => {
    if (e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, .mulligan-layer, .pile-zone')) return;
    e.preventDefault();
    const half = target.closest('.board-half-top') ? topPlayer : bottomPlayer;
    useUIStore.getState().openContextMenu(e.clientX, e.clientY, buildBoardMenuItems(half, activeViewer, dispatch));
  };

  return (
    <DndContext
      sensors={sensors}
      measuring={MEASURING}
      collisionDetection={cardAwareCollisionDetection}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={(e) => {
        handleDragEnd(e);
        clearActiveDrag();
      }}
      onDragCancel={clearActiveDrag}
    >
      <BoardLayoutContext.Provider value={layout}>
      <div className={`board-root${activeDrag ? ' dragging-active' : ''}${concentrating ? ' is-concentrating' : ''}${state?.leylineStep ? ' is-leyline-step' : ''}`} style={boardLayoutCssVars(layout) as React.CSSProperties}>
        <div ref={surfaceRef} className="board-play-surface" onContextMenu={onBoardContextMenu}>
          <div className="board-half board-half-top">
            <ErrorBoundary name="ascended field"><AscendedField player={topPlayer} half="top" /></ErrorBoundary>
            <PlayerArea player={topPlayer} isOpponent pendingPaymentLeylineIds={pendingPaymentLeylineIds} />
          </div>
          <div className="board-divider">
            <InitiativeIndicator />
            <ConcentrateBanner />
            <LeylineStepBanner />
            <TurnTriggers />
            <ChantsZone viewer={activeViewer} />
            <AbilityPrompt />
            <CombatBar />
          </div>
          <div className="board-half board-half-bottom">
            <ErrorBoundary name="ascended field"><AscendedField player={bottomPlayer} half="bottom" /></ErrorBoundary>
            <PlayerArea player={bottomPlayer} isOpponent={false} pendingPaymentLeylineIds={pendingPaymentLeylineIds} />
          </div>
          <ErrorBoundary name="turn effects"><TurnFx /></ErrorBoundary>
          <ErrorBoundary name="concentrate orbs"><ConcentrateOrbs /></ErrorBoundary>
          <ErrorBoundary name="concentrate ambience"><ConcentrateAmbience /></ErrorBoundary>
          <ErrorBoundary name="dice"><DiceFx /></ErrorBoundary>
          <ErrorBoundary name="combat"><CombatFx /></ErrorBoundary>
          <ErrorBoundary name="last breath"><LastBreath /></ErrorBoundary>
          <Notice />
          <MulliganWindow />
          <MulliganStatus />
          <MatchFlow />
          <RevealedHandWindow />
          <RevealStatus />
          <NetBanner />
        </div>
        <Sidebar />
      </div>
      </BoardLayoutContext.Provider>
      <DragOverlay dropAnimation={null} modifiers={DRAG_OVERLAY_MODIFIERS}>
        {activeCard ? (
          <div className="drag-overlay-wrap">
            {held.now?.cardId === activeCard.id ? <HeldCard>{overlayCard(activeCard)}</HeldCard> : overlayCard(activeCard)}
            {activeDrag?.groupCount && activeDrag.groupCount > 1 && (
              <span className="drag-overlay-count">{activeDrag.groupCount}</span>
            )}
          </div>
        ) : null}
      </DragOverlay>
      {marqueeBox && (marqueeBox.w > MARQUEE_THRESHOLD || marqueeBox.h > MARQUEE_THRESHOLD) && (
        <div
          className="selection-box"
          style={{ left: marqueeBox.x, top: marqueeBox.y, width: marqueeBox.w, height: marqueeBox.h }}
        />
      )}
      <ErrorBoundary name="arrows"><ArrowLayer /></ErrorBoundary>
      {expandedZone && (
        <ZoneOverlay
          player={expandedZone.player}
          zone={expandedZone.zone}
          cards={Object.values(state.cards).filter((c) => c.owner === expandedZone.player && c.zone === expandedZone.zone)}
          label={expandedZone.zone}
          viewer={activeViewer}
        />
      )}
      <LordMenu />
      <AbilityMenu />
      <ContextMenu />
      <PeekOverlay />
      <TokenPickerOverlay />
      <ErrorBoundary name="preview"><PreviewPane /></ErrorBoundary>
      <SettingsModal />
    </DndContext>
  );
}
