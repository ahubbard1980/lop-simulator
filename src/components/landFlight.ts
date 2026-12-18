import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useGameStore } from '../engine/store';
import { useMultiplayerStore } from '../net/multiplayerStore';
import type { CardInstance } from '../engine/types';
import { SFX, playSfx, preloadSfx } from '../audio/sfx';

// Playing a card onto the field (or the Leyline row): instead of popping
// into its slot, the card is picked up where it was let go (or where it sat
// before, for plays that weren't a drag — e.g. the opponent's, online),
// drifts a little to the right as it grows slightly, as if lifted off the
// table, then glides down into its slot and settles with a soft gold ring.
//
// The card's old element (or the drag ghost) is only on screen until React
// re-renders, so a single store subscription notes where each arriving card
// was — the store notifies subscribers synchronously, before the re-render —
// and the zone that then renders the card flies it in from there.
//
// The Chants stack (ChantsZone.tsx) uses the same flight — flyCardIn — with
// its own violet landing, and the Dustrealm and Banished piles (PileZone.tsx,
// usePileArrivals) with theirs (pileFx.ts).

/**
 * The zones whose arrivals fly in, each with where it renders its cards
 * (skipped when looking for where a card came from). Moves within one
 * group — field ⇄ Leyline row — aren't arrivals.
 */
const ZONES: Record<string, string> = {
  field: '.field-zone, .leyline-row-zone',
  leylineRow: '.field-zone, .leyline-row-zone',
  dustrealm: '.pile-zone-dustrealm',
  banished: '.pile-zone-banished',
};
/** The drift out (lifting, growing a little, sliding right), then the glide down into the slot. */
const DRIFT_MS = 330;
const DROP_MS = 600;
/** Where an arriving card was: its centre on screen, its drawn width and its tilt there (degrees). */
export interface Source {
  x: number;
  y: number;
  width: number;
  tilt: number;
}
const sources = new Map<string, Source>();

/** Cards on their way to a pile wait this long first: combat is still showing the blow that felled them (CombatFx.tsx). */
export function holdPileArrivals(ms: number) {
  heldUntil = performance.now() + ms;
}
let heldUntil = 0;
let subscribed = false;

/** Effects still playing out (blows, the fallen burning away, the stack resolving) for this long. */
export function holdFx(ms: number) {
  fxUntil = Math.max(fxUntil, performance.now() + ms);
}
let fxUntil = 0;

/**
 * A value that turns on only once combat has finished showing its blows:
 * whatever it switches on (Concentrate's dimming and opening) waits its
 * turn instead of covering the fight. It turns off at once.
 */
export function useAfterFx<T>(value: T): T {
  const [shown, setShown] = useState(value);
  useLayoutEffect(() => {
    const wait = value ? Math.max(heldUntil, fxUntil) - performance.now() : 0;
    if (wait <= 0) {
      setShown(value);
      return;
    }
    const t = window.setTimeout(() => setShown(value), wait + 120);
    return () => window.clearTimeout(t);
  }, [value]);
  return shown;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** How far an element is turned on screen right now, in degrees: its own rotation plus its ancestors' (mid-transition values included). */
export function screenTilt(el: Element | null): number {
  let deg = 0;
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    const t = getComputedStyle(e).transform;
    if (t && t !== 'none') {
      const m = new DOMMatrix(t);
      deg += (Math.atan2(m.b, m.a) * 180) / Math.PI;
    }
  }
  return deg;
}

/**
 * Where a card is on screen right now — the drag ghost if it's mid-drop,
 * else its element outside `arriving` (the zone it's joining, already
 * rendering it there or about to) — how wide it's drawn there, and how it's
 * turned. A tilted card (the hand fan) has a bounding box wider than itself:
 * a w×h card turned by θ at scale a spans a(w|cosθ| + h|sinθ|) across,
 * which gives a back.
 */
export function currentSource(cardId: string, arriving: string): Source | null {
  const els = Array.from(document.querySelectorAll<HTMLElement>(`[data-card-id="${CSS.escape(cardId)}"]`));
  const el = els.find((e) => e.closest('.drag-overlay-wrap')) ?? els.find((e) => !e.closest(`${arriving}, .preview-pane, .lord-zoom`));
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  if (!r.width || !r.height || !w || !h) return null;
  const tilt = screenTilt(el);
  const rad = (tilt * Math.PI) / 180;
  const a = r.width / (w * Math.abs(Math.cos(rad)) + h * Math.abs(Math.sin(rad))) || 1;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: a * w, tilt };
}

function ensureSubscribed() {
  if (subscribed) return;
  subscribed = true;
  useGameStore.subscribe((st, prev) => {
    const cur = st.state?.cards;
    const old = prev.state?.cards;
    if (!cur || !old || cur === old) return;
    // A client catching up on the log after a refresh replays moves nobody
    // is watching happen.
    const net = useMultiplayerStore.getState();
    if (net.mySeat !== null && !net.synced) return;
    Object.values(cur).forEach((c) => {
      const was = old[c.id];
      const arriving = ZONES[c.zone];
      if (!arriving || !was || ZONES[was.zone] === arriving) return;
      const src = currentSource(c.id, arriving);
      if (src) sources.set(c.id, src);
    });
  });
}

/**
 * Two legs, on a fixed-position copy of the card while the real one waits
 * hidden: the drift out from where it was, then — measuring the slot only
 * now, since the row re-fits itself around the new card (and an empty row
 * hasn't been measured at all yet) — the glide down into it.
 *
 * `tint` adds a coloured glow to the copy's shadow while it flies; `tone`
 * is a filter it takes on as it lifts and keeps down to the slot, given as
 * [the same functions at no effect, at full effect] so the two blend;
 * `onLand` replaces the default settle (a squash and a soft gold ring) once
 * the real card is back; `thump` plays the card-on-the-table sound as it
 * touches down.
 */
export function flyCardIn(
  target: HTMLElement,
  from: Source,
  delay: number,
  opts: {
    tint?: string;
    tone?: [string, string];
    /** The zone's own landing, in place of the gold ring. */
    onLand?: (target: HTMLElement) => void;
    thump?: boolean;
    /** Out of sight until its delay is up. */
    unseen?: boolean;
  } = {},
) {
  const w = target.offsetWidth;
  const h = target.offsetHeight;
  if (!w || !h) return;
  // The card's own turn in its slot — creatures enter exhausted (90°), the
  // opponent's cards read upside down (180°). The copy starts at the tilt it
  // had where it came from, straightens as it lifts, and takes this turn on
  // the way down, so it visibly lands and tips over rather than starting sideways.
  const turn = screenTilt(target.parentElement) + Number(/rotate\((-?[\d.]+)deg\)/.exec(target.style.transform || '')?.[1] ?? 0);
  // Go the short way round (e.g. a 180° card coming from a -5° slot).
  const start = from.tilt + 360 * Math.round((turn - from.tilt) / 360);
  const fx = from.x;
  const fy = from.y;

  // GPU-only flight: the wrapper only moves (transform), carrying a static
  // shadow (and the pile's coloured glow) that the compositor draws with it;
  // the card inside only changes brightness/tone — filters that don't move
  // pixels, so they run on the compositor too. Animating a drop-shadow or a
  // box-shadow instead would repaint the card every frame of the flight,
  // right while the zone it lands in re-renders.
  const ghost = document.createElement('div');
  ghost.className = 'card-play-flight';
  const tint = opts.tint ? ` ${opts.tint}` : '';
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${fx - w / 2}px`,
    top: `${fy - h / 2}px`,
    width: `${w}px`,
    height: `${h}px`,
    zIndex: '5000',
    pointerEvents: 'none',
    filter: `drop-shadow(0 12px 14px rgba(0,0,0,0.5))${tint}`,
  });
  const face = target.cloneNode(true) as HTMLElement;
  face.classList.remove('card-land');
  Object.assign(face.style, { position: 'absolute', left: '0', top: '0', width: `${w}px`, height: `${h}px`, margin: '0', transform: 'none', transition: 'none' });
  ghost.appendChild(face);
  document.body.appendChild(ghost);
  if (opts.unseen && delay > 0) {
    ghost.style.visibility = 'hidden';
    window.setTimeout(() => (ghost.style.visibility = ''), delay);
  }
  // The real card waits, hidden. This flight replaces its own CSS drop-in
  // (.card-land and its ripple), so those are run to their end now, while
  // it's out of sight. Finished, they stay finished — the class is still
  // there, so nothing restarts them (toggling a class to suppress them did:
  // taking it off replayed the whole drop-in after the card had landed).
  target.getAnimations({ subtree: true }).forEach((a) => {
    if (a instanceof CSSAnimation && (a.animationName === 'card-land' || a.animationName === 'card-land-ripple')) a.finish();
  });
  target.style.visibility = 'hidden';

  // The card as it was drawn where it came from (drag ghost, hand slot).
  const s0 = from.width / w || 1;
  const bs = parseFloat(getComputedStyle(target).getPropertyValue('--bs')) || 1;
  const drift = 26 * bs;
  const lift = 10 * bs;
  const tf = (x: number, y: number, s: number, r: number) => `translate(${x}px, ${y}px) scale(${s}) rotate(${r}deg)`;
  const [toneOff, toneOn] = opts.tone ? [`${opts.tone[0]} `, `${opts.tone[1]} `] : ['', ''];
  // Lifted: straightened — to its final turn if that's only a nudge away, else upright, to tip over as it drops.
  const liftTurn = Math.abs(turn - start) <= 45 ? turn : Math.round(start / 90) * 90;
  const liftedAt = tf(drift, -lift, s0 * 1.14, liftTurn);
  const liftedLook = `${toneOn}brightness(1.12)`;
  ghost.animate([{ transform: tf(0, 0, s0, start) }, { transform: liftedAt }], { duration: DRIFT_MS, delay, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' });
  face.animate([{ filter: `${toneOff}brightness(1)` }, { filter: liftedLook }], { duration: DRIFT_MS, delay, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' });

  let landed = false;
  const land = () => {
    if (landed) return;
    landed = true;
    ghost.remove();
    target.style.visibility = '';
    if (!target.isConnected) return;
    if (opts.thump) playSfx(SFX.cardLand);
    // Settles with a touch of weight, then a soft gold ring (unless the zone
    // has its own — handed the card before the squash, so it measures the
    // card at its real size).
    if (opts.onLand) opts.onLand(target);
    target.animate([{ scale: '0.975' }, { scale: '1.01' }, { scale: '1' }], { duration: 320, easing: 'ease-out' });
    if (opts.onLand) return;
    // The ring is its own element, scaling out and fading — no box-shadow to repaint.
    const ring = document.createElement('span');
    ring.className = 'card-land-ring';
    target.appendChild(ring);
    ring
      .animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.16, 1.12)', opacity: 0 }], { duration: 800, easing: 'ease-out', fill: 'forwards' })
      .finished.catch(() => {})
      .finally(() => ring.remove());
  };
  window.setTimeout(() => {
    if (!target.isConnected) return land();
    const to = target.getBoundingClientRect();
    if (!to.width) return land();
    const k = Math.sqrt((to.width * to.height) / (w * h)) || 1;
    const tx = to.left + to.width / 2 - fx;
    const ty = to.top + to.height / 2 - fy;
    const drop = ghost.animate(
      [
        { transform: liftedAt, offset: 0, easing: 'cubic-bezier(0.55, 0, 0.3, 1)' },
        { transform: tf(tx, ty - 3 * bs, k * 1.025, turn), offset: 0.8, easing: 'ease-out' },
        { transform: tf(tx, ty, k, turn), offset: 1 },
      ],
      { duration: DROP_MS, fill: 'both' },
    );
    face.animate([{ filter: liftedLook }, { filter: `${toneOn}brightness(1.05)`, offset: 0.8 }, { filter: `${toneOn}brightness(1)` }], { duration: DROP_MS, fill: 'both' });
    drop.onfinish = land;
    drop.oncancel = land;
    // Animation events only fire on rendered frames; a timer still runs in a
    // background tab, so the real card always comes back.
    window.setTimeout(land, DROP_MS + 150);
  }, delay + DRIFT_MS);
}

/**
 * Flies cards that just arrived in this zone in from where they were (see
 * the comment at the top); `landingFor` can give a card its own landing in
 * place of the gold ring.
 *
 * A token comes from nowhere, so it has no flight: it just drops in with
 * .card-land. It still hits the table with the same thump, timed to that
 * drop-in's touch-down.
 */
/** When .card-land (0.95s, eased) touches down. */
const TOKEN_TOUCHDOWN_MS = 450;
export function useLandFlights(
  containerRef: RefObject<HTMLElement | null>,
  cards: CardInstance[],
  landingFor?: (card: CardInstance) => ((target: HTMLElement) => void) | undefined,
) {
  ensureSubscribed();
  useLayoutEffect(() => preloadSfx(SFX.cardLand), []);
  const known = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    const before = known.current;
    known.current = new Set(cards.map((c) => c.id));
    // Not on first showing (a reload), nor while an online game catches up.
    const net = useMultiplayerStore.getState();
    if (!before || (net.mySeat !== null && !net.synced)) return;
    let n = 0;
    cards.forEach((c) => {
      if (before.has(c.id) || sources.has(c.id) || !c.id.startsWith('token_') || n >= 4) return;
      window.setTimeout(() => playSfx(SFX.cardLand), TOKEN_TOUCHDOWN_MS + n++ * 90);
    });
  }, [cards]);
  useLayoutEffect(() => {
    const root = containerRef.current;
    if (!root || sources.size === 0) return;
    let n = 0;
    cards.forEach((c) => {
      const from = sources.get(c.id);
      if (!from) return;
      sources.delete(c.id);
      if (prefersReducedMotion()) return;
      const el = root.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(c.id)}"]`);
      if (el) flyCardIn(el, from, n++ * 90, { onLand: landingFor?.(c), thump: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, containerRef]);
}

/**
 * A pile (Dustrealm, Banished) only shows its top card: every card that just
 * arrived has its source used up here, and only the one now on top flies in.
 */
export function usePileArrivals(
  containerRef: RefObject<HTMLElement | null>,
  cards: CardInstance[],
  topId: string | undefined,
  opts: Parameters<typeof flyCardIn>[3],
) {
  ensureSubscribed();
  useLayoutEffect(() => {
    const root = containerRef.current;
    if (!root || sources.size === 0) return;
    let from: Source | undefined;
    cards.forEach((c) => {
      const src = sources.get(c.id);
      if (!src) return;
      sources.delete(c.id);
      if (c.id === topId) from = src;
    });
    if (!from || !topId || !opts || prefersReducedMotion()) return;
    const el = root.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(topId)}"]`);
    const wait = Math.max(0, heldUntil - performance.now());
    if (el) flyCardIn(el, from, wait, { ...opts, unseen: wait > 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, topId, containerRef]);
}
