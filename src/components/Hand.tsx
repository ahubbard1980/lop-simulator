import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDndMonitor } from '@dnd-kit/core';
import type { CardInstance, PlayerId } from '../engine/types';
import { DraggableCard } from './DraggableCard';
import { inList, listed, usableNow } from './playCards';
import { DroppableZone } from './DroppableZone';
import { zoneDropId } from './dnd';
import { useGameStore } from '../engine/store';
import { canPlayLeyline, isLeylineCard } from '../engine/leylineStep';
import { BOARD_CARD_W, CARD_RATIO, boardCardScale, handHoverHeight, useBoardLayout } from './boardScale';
import { ARRIVE_STAGGER_MS, drawSounds, handArrivals, openingHandover } from './handArrivals';
import { arrange, useHandOrder } from './handOrder';
import { HELD_SCALE, held } from './heldCard';
import { prefersReducedMotion } from './landFlight';
import { SFX, cardDrawSound, playSfx, preloadSfx } from '../audio/sfx';

/** Kept opening-hand cards (handArrivals) gliding from the mulligan window into their slots. */
const ARRIVE_MS = 620;

/**
 * A card that was shown at `from` (screen px, upright) glides into its fan
 * slot: a fixed-position copy travels while the real card waits hidden, and
 * the slot is measured only when the copy sets off (after `delay`), at the
 * slot's own tilt.
 */
function flyFromRect(inner: HTMLElement, slot: HTMLElement, from: DOMRect, delay: number, handTurn = 0) {
  const w = inner.offsetWidth;
  const h = inner.offsetHeight;
  if (!w || !h) return;
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  const ghost = inner.cloneNode(true) as HTMLElement;
  ghost.className = 'hand-draw-flight';
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${fx - w / 2}px`,
    top: `${fy - h / 2}px`,
    width: `${w}px`,
    height: `${h}px`,
    margin: '0',
    zIndex: '5000',
    pointerEvents: 'none',
    transform: `scale(${from.width / w})`,
  });
  document.body.appendChild(ghost);
  inner.style.visibility = 'hidden';
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    ghost.remove();
    inner.style.visibility = '';
  };
  window.setTimeout(() => {
    if (!slot.isConnected) return finish();
    const r = slot.getBoundingClientRect();
    const tx = r.left + r.width / 2 - fx;
    const ty = r.top + r.height / 2 - fy;
    // handTurn: the opponent's hand sits turned upside down along the top.
    const tilt = Number(slot.dataset.rot ?? 0) + handTurn;
    const anim = ghost.animate(
      [
        { transform: `translate(0px, 0px) rotate(0deg) scale(${from.width / w})`, filter: 'drop-shadow(0 10px 18px rgba(0,0,0,0.5))', offset: 0 },
        { transform: `translate(${tx * 0.55}px, ${ty * 0.55 - 24}px) rotate(${tilt * 0.5}deg) scale(${(from.width / w + 1) / 2})`, offset: 0.5 },
        { transform: `translate(${tx}px, ${ty}px) rotate(${tilt}deg) scale(1)`, filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.4))', offset: 1 },
      ],
      { duration: ARRIVE_MS, easing: 'cubic-bezier(0.45, 0, 0.25, 1)', fill: 'both' },
    );
    anim.onfinish = finish;
    anim.oncancel = finish;
    // Animation events wait for a rendered frame; a timer doesn't.
    window.setTimeout(finish, ARRIVE_MS + 150);
  }, delay);
}

/** The same cards, with one of them moved to a place in the row. */
function putAt(cards: CardInstance[], id: string, index: number): CardInstance[] {
  const card = cards.find((c) => c.id === id);
  if (!card) return cards;
  const rest = cards.filter((c) => c.id !== id);
  rest.splice(index, 0, card);
  return rest;
}

interface HandProps {
  player: PlayerId;
  cards: CardInstance[];
  faceUp: boolean;
  viewer: PlayerId;
  isOpponent?: boolean;
}

const MAX_HAND = 7;

// Fan geometry, all relative to the hand card's own size so the fan looks
// the same at every board scale.
/** Widest gap between neighboring card centers, as a fraction of card width. */
const MAX_SPACING = 0.68;
/** Most rotation per step out from the middle (deg), and the total it's capped at. */
const MAX_ANGLE_STEP = 5;
const MAX_TOTAL_ANGLE = 26;
/** How far the outer cards drop below the middle ones (px per step², as a fraction of card height). */
const ARC_DROP = 0.016;
/** Top of the middle card, below the hand band's top edge (px at s = 1). */
const REST_TOP = 8;
/** Neighbors slide away from the hovered card by this much of a card width, fading with distance. */
const NEIGHBOR_PUSH = [0, 0.42, 0.22, 0.1];
/**
 * A card let go in the hand, or that comes back to it: how long it takes to
 * settle into its place, and how far the mouse has to move after that before
 * cards pop out again (so the one just put down doesn't leap straight up).
 */
const LAND_MS = 230;
const HOVER_AGAIN_PX = 6;
/** The shortest gap between two sounds as cards are passed: swept across fast, they'd run together. */
const PASS_GAP_MS = 80;
/** Deck → hand flight: duration, and the stagger between cards drawn together. */
const DRAW_MS = 680;
const DRAW_STAGGER_MS = 110;
/**
 * A face-up draw (your own) is shown off on the way: the card flips over as
 * it lifts off the deck to the middle of your side of the field, shown a
 * little enlarged, holds there a moment, then drops into its slot. Timeline
 * as fractions of SHOWCASE_MS — flip edge-on at FLIP_AT, arrive at
 * ARRIVE_AT, leave at LEAVE_AT. Cards drawn together line up side by side.
 */
const SHOWCASE_MS = 1500;
const SHOWCASE_STAGGER_MS = 150;
const SHOWCASE_SCALE = 1.45;
const FLIP_AT = 0.16;
const ARRIVE_AT = 0.34;
const LEAVE_AT = 0.64;

/**
 * The showcase flight. A fixed-position copy of the drawn card travels in
 * screen space (above everything, unaffected by the fan's rotation) while
 * the real card waits hidden in its slot. Two legs: deck → flip → shown off
 * → hold, then — measuring the slot only now, since the fan re-spaces
 * itself around a new card — down into the slot at the slot's own tilt.
 */
function flyShowcase(o: {
  inner: HTMLElement;
  slot: HTMLElement;
  from: { x: number; y: number; scale: number };
  show: { x: number; y: number };
  bs: number;
  delay: number;
  onFlip: () => void;
}) {
  const { inner, slot, from, show, bs, delay } = o;
  const w = inner.offsetWidth;
  const h = inner.offsetHeight;
  const ghost = inner.cloneNode(true) as HTMLElement;
  ghost.className = 'hand-draw-flight';
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${from.x - w / 2}px`,
    top: `${from.y - h / 2}px`,
    width: `${w}px`,
    height: `${h}px`,
    margin: '0',
    zIndex: '5000',
    pointerEvents: 'none',
  });
  document.body.appendChild(ghost);
  inner.style.visibility = 'hidden';

  const t = (x: number, y: number, sc: number, ry: number, rz = 0) =>
    `perspective(1100px) translate(${x}px, ${y}px) rotate(${rz}deg) scale(${sc}) rotateY(${ry}deg)`;
  const sx = show.x - from.x;
  const sy = show.y - from.y;
  const mx = sx * 0.5;
  const my = sy * 0.5 - 30 * bs;
  const midScale = (from.scale + SHOWCASE_SCALE) / 2;
  const lift = 6 * bs;
  const leg1 = SHOWCASE_MS * LEAVE_AT;
  const leg2 = SHOWCASE_MS - leg1;
  const at = (x: number) => x / LEAVE_AT;
  ghost.animate(
    [
      { transform: t(0, 0, from.scale, 0), offset: 0, easing: 'cubic-bezier(0.4, 0, 0.9, 0.6)' },
      { transform: t(mx, my, midScale, 90), offset: at(FLIP_AT) },
      { transform: t(mx, my, midScale, -90), offset: at(FLIP_AT) + 0.0001, easing: 'cubic-bezier(0.15, 0.5, 0.3, 1)' },
      { transform: t(sx, sy, SHOWCASE_SCALE, 0), offset: at(ARRIVE_AT), easing: 'ease-in-out' },
      { transform: t(sx, sy - lift, SHOWCASE_SCALE * 1.02, 0), offset: 1 },
    ],
    { duration: leg1, delay, fill: 'both' },
  );
  // At the edge-on point: flip the real card's state, then take the face
  // (now rendered, though hidden, in the slot) for the copy.
  window.setTimeout(() => {
    o.onFlip();
    window.setTimeout(() => ghost.replaceChildren(...Array.from((inner.cloneNode(true) as HTMLElement).childNodes)), 20);
  }, delay + SHOWCASE_MS * FLIP_AT);

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    ghost.remove();
    inner.style.visibility = '';
  };
  window.setTimeout(() => {
    // Where the slot is now, and how it's tilted.
    const r = inner.getBoundingClientRect();
    const tx = r.left + r.width / 2 - from.x;
    const ty = r.top + r.height / 2 - from.y;
    const tilt = Number(slot.dataset.rot ?? 0);
    const drop = ghost.animate(
      [
        { transform: t(sx, sy - lift, SHOWCASE_SCALE * 1.02, 0), offset: 0, easing: 'cubic-bezier(0.5, 0, 0.25, 1)' },
        { transform: t(tx, ty, 1, 0, tilt), offset: 1 },
      ],
      { duration: leg2, fill: 'both' },
    );
    drop.onfinish = finish;
    drop.oncancel = finish;
    // Animation events wait for a rendered frame; a timer doesn't.
    window.setTimeout(finish, leg2 + 150);
  }, delay + leg1);
}

// The hand sits in a short band along the board's edge with most of each
// card tucked past it — enough shows to recognize every card at a glance,
// and the field gets the vertical room. Hovering a card lifts it fully into
// view, straightens it, and enlarges it to a readable size; its neighbors
// slide aside. Hover is decided from the pointer's horizontal position over
// the band (nearest card center), not from whichever tilted card happens to
// be painted on top — rotated, overlapping hit boxes are what made the old
// fan unreliable to hover and click.
//
// Your own hand can be rearranged by dragging cards about in it. The cards
// part where the held one would go and close up when it leaves; let go, it
// glides in from the cursor and they close over it. The order is only how you
// hold your cards (handOrder.ts). The slots stay in the same order in the page
// throughout: moving an element there cuts its transition short.
export function Hand({ player, cards, faceUp, viewer, isOpponent }: HandProps) {
  const layout = useBoardLayout();
  const over = cards.length > MAX_HAND;

  const fanRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => preloadSfx(SFX.handDrop), []);
  useEffect(() => {
    const el = fanRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Only the viewer's own face-up hand pops cards out — the opponent's
  // hand is face-down (nothing to read) and sits upside down along the top.
  const interactive = !isOpponent && faceUp;
  // In the Leyline step — and in Concentrate, if you haven't played one this
  // turn — the Leylines you can play light up and the rest of your hand
  // greys out (only in your own view: the opponent's hand stays a row of
  // backs, so it gives nothing away).
  // Cards that can be cast right now, for whoever can see them.
  const castable = useGameStore((st) => (interactive && st.state ? listed(usableNow(st.state, player).cast) : ''));
  const leylineTime = useGameStore((st) => !!st.state && canPlayLeyline(st.state, player));
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const order = useHandOrder((o) => (interactive ? o.orders[player] : undefined));
  const setOrder = useHandOrder((o) => o.setOrder);
  /** The cards as they're held, left to right. */
  const shown = useMemo(() => arrange(cards, order), [cards, order]);
  // Forget cards that have left, so one that comes back later joins at the end.
  useEffect(() => {
    if (!order || cards.length === 0) return;
    const here = order.filter((id) => cards.some((c) => c.id === id));
    if (here.length !== order.length) setOrder(player, here);
  }, [cards, order, player, setOrder]);

  /** One of these cards is being dragged: where it would go, and whether it's over the hand. */
  const [hold, setHold] = useState<{ id: string; index: number; over: boolean } | null>(null);
  /** One was just let go and is gliding to its place. */
  const [landing, setLanding] = useState<{ id: string; x: number; y: number; lean: number } | null>(null);
  /** Where a card was last put down: nothing pops out until the mouse moves off. */
  const quiet = useRef<{ x: number; y: number } | null>(null);
  const holdRef = useRef(hold);
  useEffect(() => {
    holdRef.current = hold;
  }, [hold]);

  const letGo = (keep: boolean) => {
    const h = holdRef.current;
    if (!h) return;
    setHold(null);
    if (keep && h.over) setOrder(player, putAt(shown, h.id, h.index).map((c) => c.id));
    // Played, it has gone. Otherwise (put down here, or it couldn't be played) back it comes.
    const now = held.now;
    if (now?.cardId !== h.id || useGameStore.getState().state?.cards[h.id]?.zone !== 'hand') return;
    quiet.current = { x: now.x, y: now.y };
    setLanding({ id: h.id, x: now.x, y: now.y, lean: now.lean });
  };
  useDndMonitor({
    onDragStart: ({ active }) => {
      setHoveredId(null);
      const id = active.data.current?.cardId as string | undefined;
      const index = interactive ? shown.findIndex((c) => c.id === id) : -1;
      if (!id || index < 0) return;
      // Caught again while still settling.
      setLanding((l) => (l?.id === id ? null : l));
      const next = { id, index, over: true };
      holdRef.current = next;
      setHold(next);
    },
    onDragOver: ({ over }) => setHold((h) => (h ? { ...h, over: over?.id === zoneDropId(player, 'hand') } : h)),
    onDragEnd: () => letGo(true),
    onDragCancel: () => letGo(false),
  });

  // Draw animation: a card that was in this player's deck on the previous
  // render and is in the hand now flies from the deck pile to its slot. A
  // card you can see flips face-up as it leaves the deck, is shown off in
  // the middle of your side of the field (see SHOWCASE_MS), then drops into
  // the fan; a hidden one (the opponent's) just arcs over face-down. Cards
  // that reach the hand any other way keep the plain rise-in (.hand-card-draw).
  // `flyingFaceDown` holds the cards still showing their back mid-flight.
  const playerCards = useGameStore((st) => st.state?.cards);
  const prevZonesRef = useRef<Map<string, string> | null>(null);
  const [flyingFaceDown, setFlyingFaceDown] = useState<Set<string>>(() => new Set());
  const [fromDeck, setFromDeck] = useState<Set<string>>(() => new Set());

  const { s } = layout;
  const cardW = BOARD_CARD_W.hand * s;
  const cardH = cardW * CARD_RATIO;
  const cardScale = boardCardScale('hand', s);
  const bandH = layout.handVisibleH;

  const count = cards.length;
  const width = containerWidth || cardW * 6;
  const spacingFor = (n: number) => (n > 1 ? Math.min(cardW * MAX_SPACING, Math.max(cardW * 0.18, (width - cardW * 1.3) / (n - 1))) : 0);

  // The row being laid out: with the held card where it would go, or without it while it's away.
  const away = !!hold && !hold.over;
  const row = useMemo(() => (!hold ? shown : hold.over ? putAt(shown, hold.id, hold.index) : shown.filter((c) => c.id !== hold.id)), [shown, hold]);
  const mid = (row.length - 1) / 2;
  const spacing = spacingFor(row.length);
  const angleStep = row.length > 1 ? Math.min(MAX_ANGLE_STEP, MAX_TOTAL_ANGLE / (row.length - 1)) : 0;
  // The gap for it. Wide enough that the cards to its right are clear of it,
  // so it can go from on top of them all to its place among them unseen.
  const gapId = hold?.over ? hold.id : !hold ? landing?.id : undefined;
  const gapAt = gapId ? row.findIndex((c) => c.id === gapId) : -1;
  const parting = gapAt >= 0 && gapAt < row.length - 1 ? Math.max(0, cardW - spacing) / 2 : 0;

  // While one is held: which place is the cursor nearest? Measured against the
  // places with no gap, so opening it can't change the answer.
  const heldId = hold?.id;
  const evenSpacing = spacingFor(count);
  useEffect(() => {
    if (!heldId) return;
    let sounded = 0;
    const onMove = (e: PointerEvent) => {
      const fan = fanRef.current;
      if (!fan || evenSpacing === 0) return;
      const at = (e.clientX - fan.getBoundingClientRect().left - width / 2) / evenSpacing + (count - 1) / 2;
      const h = holdRef.current;
      // Just past half way before it changes, or a hand held on the line would flicker between two.
      if (!h || Math.abs(at - h.index) < 0.58) return;
      const index = Math.max(0, Math.min(count - 1, Math.round(at)));
      if (index === h.index) return;
      holdRef.current = { ...h, index };
      setHold((cur) => (cur ? { ...cur, index } : cur));
      const now = performance.now();
      if (!h.over || now - sounded < PASS_GAP_MS) return;
      sounded = now;
      playSfx(SFX.handPass, e.clientX);
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [heldId, evenSpacing, count, width]);

  // The popped-out card fills most of the half's height (capped so it never
  // dwarfs the board on a very tall window), anchored to the band's bottom.
  const hoverH = handHoverHeight(layout);
  const hoverScale = Math.max(1, hoverH / cardH);
  const hoverW = cardW * hoverScale;

  const hoveredIndex = hoveredId && !hold && !landing ? row.findIndex((c) => c.id === hoveredId) : -1;

  // From the cursor into its place. The slot is already there and doesn't
  // animate itself (.is-landing), so what's measured is where it will rest.
  useLayoutEffect(() => {
    if (!landing) return;
    const slot = fanRef.current?.querySelector<HTMLElement>(`[data-hand-slot="${CSS.escape(landing.id)}"]`);
    const inner = slot?.querySelector<HTMLElement>('.hand-card-draw');
    let anim: Animation | undefined;
    if (slot && inner && !prefersReducedMotion()) {
      const r = slot.getBoundingClientRect();
      const tilt = Number(slot.dataset.rot ?? 0);
      const a = (-tilt * Math.PI) / 180;
      const dx = landing.x - (r.left + r.width / 2);
      const dy = landing.y - (r.top + r.height / 2);
      anim = inner.animate(
        [
          { transform: `translate(${dx * Math.cos(a) - dy * Math.sin(a)}px, ${dx * Math.sin(a) + dy * Math.cos(a)}px) rotate(${landing.lean - tilt}deg) scale(${HELD_SCALE})` },
          { transform: 'translate(0px, 0px) rotate(0deg) scale(1)' },
        ],
        { duration: LAND_MS, easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)' },
      );
    }
    const timer = window.setTimeout(() => setLanding(null), anim ? LAND_MS : 0);
    return () => {
      window.clearTimeout(timer);
      anim?.cancel();
    };
  }, [landing]);

  useLayoutEffect(() => {
    const prev = prevZonesRef.current;
    const next = new Map<string, string>();
    if (playerCards) Object.values(playerCards).forEach((c) => c.owner === player && next.set(c.id, c.zone));
    prevZonesRef.current = next;
    // First render: the hand is just being shown, not drawn into.
    if (!prev || !fanRef.current) return;
    const drawn = cards.filter((c) => prev.get(c.id) === 'deck');
    if (drawn.length === 0) return;
    // Right after the opening hand is handed back: the mulligan's replacements
    // fly in with the kept cards, and turn 1's draw waits until they're all in.
    const ho = openingHandover;
    let later: CardInstance[] = [];
    let hold = 0;
    if (ho.player === player && performance.now() - ho.at < 400) {
      ho.player = null;
      const byIndex = [...drawn].sort((x, y) => x.zoneIndex - y.zoneIndex);
      later = byIndex.slice(ho.replacements);
      const dropsEnd = ho.kept > 0 ? (ho.kept - 1) * ARRIVE_STAGGER_MS + ARRIVE_MS : 0;
      const replacementsEnd = ho.replacements > 0 ? (ho.replacements - 1) * SHOWCASE_STAGGER_MS + SHOWCASE_MS : 0;
      hold = Math.max(dropsEnd, replacementsEnd) + 200;
      ho.holdFor = player;
      ho.holdUntil = performance.now() + hold;
    } else if (ho.holdFor === player && performance.now() < (ho.holdUntil ?? 0)) {
      // A draw arriving while the handover is still landing waits for it.
      later = drawn;
      hold = (ho.holdUntil ?? 0) - performance.now();
    }
    const now = drawn.filter((c) => !later.includes(c));
    const launch = (group: CardInstance[], loud: boolean) => {
      const fan = fanRef.current;
      if (!fan) return;
      const deckEl = fan.closest('.player-area')?.querySelector('.pile-zone-deck .pile-stack');
      if (!deckEl) return;
      const from = deckEl.getBoundingClientRect();
      const fromX = from.left + from.width / 2;
      const fromY = from.top + from.height / 2;
      const showsFace = faceUp;
      // Where drawn cards are shown off: the middle of this player's field
      // (the main column), side by side when several arrive together.
      const stage = fan.closest('.player-area')?.querySelector('.main-column')?.getBoundingClientRect();
      const showW = cardW * SHOWCASE_SCALE;
      const showGap = stage ? Math.min(showW * 1.08, (stage.width * 0.92) / group.length) : 0;
      group.forEach((card, n) => {
        const slot = fanRef.current?.querySelector<HTMLElement>(`[data-hand-slot="${card.id}"]`);
        const inner = slot?.querySelector<HTMLElement>('.hand-card-draw');
        if (!slot || !inner) return;
        // Measure the slot, not `inner`: on this first frame `inner` is still
        // on the generic rise-in's opening keyframe (shifted down), which would
        // throw the start point off the deck.
        const to = slot.getBoundingClientRect();
        const dxScreen = fromX - (to.left + to.width / 2);
        const dyScreen = fromY - (to.top + to.height / 2);
        // The flight is applied inside the slot, which is rotated by its fan
        // angle (plus 180° for the opponent's upside-down hand) — rotate the
        // screen-space offset into that frame so the card starts exactly on
        // the deck.
        const angle = (((isOpponent ? 180 : 0) + Number(slot.dataset.rot ?? 0)) * Math.PI) / 180;
        const dx = dxScreen * Math.cos(angle) + dyScreen * Math.sin(angle);
        const dy = -dxScreen * Math.sin(angle) + dyScreen * Math.cos(angle);
        const startScale = BOARD_CARD_W.pile / BOARD_CARD_W.hand;
        if (showsFace && stage) {
          flyShowcase({
            inner,
            slot,
            from: { x: fromX, y: fromY, scale: startScale },
            show: { x: stage.left + stage.width / 2 + (n - (group.length - 1) / 2) * showGap, y: stage.top + stage.height / 2 },
            bs: layout.s,
            delay: n * SHOWCASE_STAGGER_MS,
            // Swap the back for the face at the edge-on point of the flip.
            onFlip: () =>
              setFlyingFaceDown((cur) => {
                const nextSet = new Set(cur);
                nextSet.delete(card.id);
                return nextSet;
              }),
          });
          return;
        }
        const arc = 40 * layout.s;
        inner.animate(
          [
            { transform: `perspective(900px) translate(${dx}px, ${dy}px) scale(${startScale}) rotateY(0deg)`, offset: 0 },
            { transform: `perspective(900px) translate(${dx * 0.45}px, ${dy * 0.45 - arc}px) scale(1.12) rotateY(${showsFace ? 90 : 0}deg)`, offset: 0.5 },
            { transform: `perspective(900px) translate(${dx * 0.45}px, ${dy * 0.45 - arc}px) scale(1.12) rotateY(${showsFace ? -90 : 0}deg)`, offset: 0.5001 },
            { transform: 'perspective(900px) translate(0px, 0px) scale(1) rotateY(0deg)', offset: 1 },
          ],
          { duration: DRAW_MS, delay: n * DRAW_STAGGER_MS, easing: 'cubic-bezier(0.3, 0.7, 0.25, 1)', fill: 'backwards' },
        );
        if (showsFace) {
          // Swap the back for the face at the edge-on midpoint of the flip.
          window.setTimeout(() => {
            setFlyingFaceDown((cur) => {
              const nextSet = new Set(cur);
              nextSet.delete(card.id);
              return nextSet;
            });
          }, n * DRAW_STAGGER_MS + DRAW_MS * 0.5);
        }
      });
      // One card sound per card drawn into your own hand, as each leaves the
      // deck. The opponent's draws stay quiet, and so do a mulligan's
      // replacements (the Mulligan window sounds those; see drawSounds) —
      // but not turn 1's draw, held until after them (`loud`).
      if (!isOpponent && (loud || performance.now() >= drawSounds.quietUntil)) {
        const gap = showsFace && stage ? SHOWCASE_STAGGER_MS : DRAW_STAGGER_MS;
        group.forEach((_, n) => window.setTimeout(() => playSfx(cardDrawSound(n, group.length), fanRef.current), n * gap));
      }
    };
    if (now.length) launch(now, false);
    if (later.length) {
      // Out of sight in their slots until their turn.
      const waiting = later
        .map((c) => fanRef.current?.querySelector<HTMLElement>(`[data-hand-slot="${c.id}"] .hand-card-draw`))
        .filter((el): el is HTMLElement => !!el);
      waiting.forEach((el) => (el.style.visibility = 'hidden'));
      window.setTimeout(() => {
        waiting.forEach((el) => (el.style.visibility = ''));
        const still = later.filter((c) => fanRef.current?.querySelector(`[data-hand-slot="${c.id}"]`));
        launch(still, true);
        // One that left the hand meanwhile never flips face up: forget it,
        // or it would show its back if it ever came back.
        const gone = later.filter((c) => !still.includes(c)).map((c) => c.id);
        if (gone.length)
          setFlyingFaceDown((cur) => {
            const nextSet = new Set(cur);
            gone.forEach((id) => nextSet.delete(id));
            return nextSet;
          });
      }, hold);
    }
    const ids = drawn.map((c) => c.id);
    const inHand = new Set(cards.map((c) => c.id));
    if (faceUp) setFlyingFaceDown((cur) => new Set([...[...cur].filter((id) => inHand.has(id)), ...ids]));
    setFromDeck((cur) => new Set([...[...cur].filter((id) => inHand.has(id)), ...ids]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerCards]);

  // Cards coming back from the mulligan window or the revealed-hand window.
  useLayoutEffect(() => {
    if (handArrivals.size === 0 || !fanRef.current) return;
    let n = 0;
    cards.forEach((card) => {
      const from = handArrivals.get(card.id);
      if (!from) return;
      handArrivals.delete(card.id);
      const slot = fanRef.current?.querySelector<HTMLElement>(`[data-hand-slot="${card.id}"]`);
      const inner = slot?.querySelector<HTMLElement>('.hand-card-draw');
      if (slot && inner) flyFromRect(inner, slot, from, n++ * ARRIVE_STAGGER_MS, isOpponent ? 180 : 0);
    });
  }, [cards, isOpponent]);

  const centerX = (i: number) => width / 2 + (i - mid) * spacing;

  const popOut = (clientX: number) => {
    const fan = fanRef.current;
    if (!fan || row.length === 0) return;
    const x = clientX - fan.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < row.length; i += 1) {
      if (Math.abs(centerX(i) - x) < Math.abs(centerX(best) - x)) best = i;
    }
    const { id } = row[best];
    if (id !== hoveredId) setHoveredId(id);
  };

  /** Is the mouse still where a card was just put down? Once it has moved off, no longer. */
  const stillThere = (e: React.PointerEvent) => {
    if (quiet.current && Math.hypot(e.clientX - quiet.current.x, e.clientY - quiet.current.y) >= HOVER_AGAIN_PX) quiet.current = null;
    return !!quiet.current;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || count === 0) return;
    if ((e.currentTarget as Element).closest('.dragging-active')) return;
    if (hold || landing) return;
    if (stillThere(e)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    // Above the band the pointer is over the lifted card itself — keep it,
    // rather than re-picking by x and flicking to a neighbor.
    if (e.clientY < rect.top && hoveredId) return;
    popOut(e.clientX);
  };

  return (
    <DroppableZone
      id={zoneDropId(player, 'hand')}
      className={`hand-zone${over ? ' hand-over' : ''}${isOpponent ? ' hand-zone-opponent' : ''}`}
    >
      <div
        ref={fanRef}
        className={`hand-fan${hold || landing ? ' is-sorting' : ''}`}
        style={{ height: bandH }}
        onPointerMove={onPointerMove}
        onPointerLeave={(e) => {
          // Off the hand and straight back to the same spot counts as moving off.
          stillThere(e);
          setHoveredId(null);
        }}
      >
        {cards.map((card) => {
          // The held card's own place, unseen, while it's away.
          const i = away && card.id === hold.id ? Math.min(hold.index, row.length) : row.findIndex((c) => c.id === card.id);
          const isHeld = card.id === hold?.id;
          const isLanding = !isHeld && card.id === landing?.id;
          const off = i - mid;
          const isHovered = i === hoveredIndex;
          let x = centerX(i) - cardW / 2;
          let y = REST_TOP * s + off * off * ARC_DROP * cardH;
          let rot = off * angleStep;
          let scale = 1;
          if (parting) x += i > gapAt ? parting : -parting;
          if (hoveredIndex >= 0 && !isHovered) {
            const dist = Math.abs(i - hoveredIndex);
            const push = NEIGHBOR_PUSH[Math.min(dist, NEIGHBOR_PUSH.length - 1)] ?? 0;
            x += Math.sign(i - hoveredIndex) * cardW * push;
          }
          if (isHovered) {
            // Straighten, then lift so the (bottom-anchored) enlarged card
            // sits just above the band's bottom edge, nudged inward if it
            // would run off either side of the board.
            rot = 0;
            scale = hoverScale;
            y = bandH - 4 * s - cardH;
            const slack = 40 * s;
            const cx = Math.min(Math.max(x + cardW / 2, hoverW / 2 - slack), width - hoverW / 2 + slack);
            x = cx - cardW / 2;
          }
          const isRevealed = card.revealedTo.includes(viewer);
          // Shown to the other player — face up to them, and glowing in
          // both players' view of the hand so it's clear it's known.
          const isShown = card.revealedTo.length > 0;
          return (
            <div
              key={card.id}
              data-hand-slot={card.id}
              data-rot={rot}
              className={`hand-card-slot${isHovered ? ' is-hovered' : ''}${isHeld ? ' is-held' : ''}${isLanding ? ' is-landing' : ''}${isShown ? ' is-revealed' : ''}${interactive && leylineTime && isLeylineCard(card) ? ' ls-playable' : ''}${inList(castable, card.id) ? ' is-castable' : ''}`}
              style={{
                width: cardW,
                height: cardH,
                zIndex: isHovered || isLanding ? 1000 : i + 1,
                transform: `translate(${x}px, ${y}px) rotate(${rot}deg) scale(${scale})`,
              }}
            >
              <div className={`hand-card-draw${fromDeck.has(card.id) ? ' hand-card-from-deck' : ''}`}>
                <DraggableCard
                  card={card}
                  size="md"
                  scale={cardScale}
                  faceDown={(!faceUp && !isRevealed) || flyingFaceDown.has(card.id)}
                  className="hand-card"
                  viewer={viewer}
                />
              </div>
            </div>
          );
        })}
      </div>
      {over && <div className="hand-warning">Hand size {count} / {MAX_HAND}</div>}
    </DroppableZone>
  );
}
