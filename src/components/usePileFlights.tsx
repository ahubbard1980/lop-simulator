import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { CardInstance } from '../engine/types';
import { CARD_BACK, CardView } from './CardView';
import { arrivalStart, ensureSubscribed, holdFx, prefersReducedMotion, screenTilt, takeSource, type Source } from './landFlight';
import { pileArrivalFx } from './pileFx';

// Cards going to the Dustrealm or Banished: discarded, milled, destroyed,
// sacrificed, banished. Each flies there from wherever it was, in one smooth
// arc, straightening as it goes and taking on its realm's look (pileFx.ts).
// Several going at once follow each other, and land in order, so the pile
// builds up card by card: until a card lands, the pile shows (and counts)
// what was there before it. One that was face down (off the deck, out of the
// other player's hand) turns over on the way.

/** The most cards seen flying at once; any more (under these) are just there. */
const MOST = 12;
/** Between one card setting off and the next, and all of them together at most. */
const GAP_MS = 120;
const SPREAD_MS = 900;
/** Off the deck it's only a short way, and a card no one has seen yet: slower, so each can be read as it turns over. */
const MILL = { ms: 1350, gap: 420, spread: 2600 };
/** Turning over off the top of the deck. */
const milled = (from: Source) => !!from.back && !!from.piled;
/** One that burned away in combat shows again as it sets off. */
const FADE_MS = 200;

interface Flight {
  card: CardInstance;
  from: Source;
  /** When it sets off (a performance.now() time). */
  at: number;
  /** Out of sight until then: combat is showing it, or it's one of a pile. */
  unseen: boolean;
  /** …and it shows again gradually: it had burned away. */
  fades: boolean;
  /** Where it is when it sets off, if not where it was. */
  place?: () => DOMRect;
  /** The last of its group: it gets the full landing. */
  last: boolean;
}

const smooth = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export function usePileFlights(
  stackRef: RefObject<HTMLElement | null>,
  zone: 'deck' | 'dustrealm' | 'banished',
  /** The pile, top first. */
  cards: CardInstance[],
  look: { scale: number; isOpponent?: boolean },
): { landed: CardInstance[]; flights: ReactNode } {
  const [flying, setFlying] = useState<Flight[]>([]);
  /** The last one to set off, so whatever comes next lands after it. */
  const lastAt = useRef(0);

  useLayoutEffect(() => {
    if (zone === 'deck') return;
    ensureSubscribed();
    const still = prefersReducedMotion();
    // The lowest first: the top card lands last.
    const arrived = cards
      .map((card) => ({ card, from: takeSource(card.id) }))
      .filter((a): a is { card: CardInstance; from: Source } => !!a.from)
      .reverse()
      .slice(-MOST);
    const here = new Set(cards.map((c) => c.id));
    if (!arrived.length || still) {
      // One that has left again mid-flight.
      setFlying((f) => (f.every((x) => here.has(x.card.id)) ? f : f.filter((x) => here.has(x.card.id))));
      return;
    }
    const slow = arrived.some((a) => milled(a.from));
    const gap = slow ? Math.min(MILL.gap, MILL.spread / arrived.length) : Math.min(GAP_MS, SPREAD_MS / arrived.length);
    const fresh = arrived.map(({ card, from }, i): Flight => {
      const start = arrivalStart(card.id);
      const at = Math.max(performance.now(), start.at, lastAt.current + gap);
      lastAt.current = at;
      if (from.back) new Image().src = card.imageUrl ?? '';
      return { card, from, at, unseen: start.unseen || !!from.piled, fades: start.unseen, place: start.place, last: i === arrived.length - 1 };
    });
    holdFx(lastAt.current - performance.now() + (slow ? MILL.ms + 100 : 1000));
    const again = new Set(fresh.map((f) => f.card.id));
    setFlying((f) => [...f.filter((x) => here.has(x.card.id) && !again.has(x.card.id)), ...fresh]);
  }, [cards, zone]);

  const land = (flight: Flight) => {
    // The pile takes it as its copy goes, in the same frame.
    flushSync(() => setFlying((f) => f.filter((x) => x !== flight)));
    const el = stackRef.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(flight.card.id)}"]`);
    if (!el) return;
    pileArrivalFx(zone)?.onLand(el, flight.last);
    el.animate([{ scale: '0.975' }, { scale: '1.01' }, { scale: '1' }], { duration: 320, easing: 'ease-out' });
  };

  const away = new Set(flying.map((f) => f.card.id));
  return {
    landed: away.size ? cards.filter((c) => !away.has(c.id)) : cards,
    flights: flying.map((f) => <FlyingCard key={f.card.id} flight={f} zone={zone} stackRef={stackRef} look={look} onLand={() => land(f)} />),
  };
}

function FlyingCard({
  flight,
  zone,
  stackRef,
  look,
  onLand,
}: {
  flight: Flight;
  zone: 'deck' | 'dustrealm' | 'banished';
  stackRef: RefObject<HTMLElement | null>;
  look: { scale: number; isOpponent?: boolean };
  onLand: () => void;
}) {
  // Outside in: what moves, with its shadow; the realm's tone; the turning over.
  const mover = useRef<HTMLDivElement>(null);
  const toner = useRef<HTMLDivElement>(null);
  const turner = useRef<HTMLDivElement>(null);
  const landing = useRef(onLand);
  useLayoutEffect(() => {
    landing.current = onLand;
  });
  const fx = pileArrivalFx(zone);

  useLayoutEffect(() => {
    const el = mover.current;
    const pile = stackRef.current;
    if (!el || !pile || !toner.current) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const { from } = flight;
    const turn = screenTilt(pile) + (look.isOpponent ? 180 : 0);
    // The short way round.
    const tilt = from.tilt + 360 * Math.round((turn - from.tilt) / 360);
    const pose = (x: number, y: number, s: number, r: number) => `translate(${x - w / 2}px, ${y - h / 2}px) scale(${s}) rotate(${r}deg)`;
    // Waiting its turn, it stays where it was.
    el.style.transform = pose(from.x, from.y, from.width / w, tilt);
    if (flight.unseen) el.style.visibility = 'hidden';

    let landed = false;
    const land = () => {
      if (landed) return;
      landed = true;
      landing.current();
    };
    let landTimer = 0;
    const setOff = window.setTimeout(() => {
      const to = pile.getBoundingClientRect();
      if (!to.width || !toner.current) return land();
      const was = flight.place?.();
      const a = was?.width ? { x: was.left + was.width / 2, y: was.top + was.height / 2 } : from;
      const b = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      const slow = milled(from);
      const ms = slow ? MILL.ms : Math.min(900, 600 + d * 0.22);
      const s0 = from.width / w;
      const s1 = to.width / w;
      // It rises toward the viewer over the middle of the way.
      const rise = Math.min(60, 14 + d * 0.09);
      const swell = slow ? 0.24 : 0.1;
      const steps = 30;
      const frames = Array.from({ length: steps + 1 }, (_, i) => {
        const p = i / steps;
        const k = smooth(p ** 0.86);
        const up = Math.sin(Math.PI * k);
        return { transform: pose(lerp(a.x, b.x, k), lerp(a.y, b.y, k) - rise * up, lerp(s0, s1, k) * (1 + swell * up), lerp(tilt, turn, smooth(clamp(p * 1.25)))) };
      });
      el.style.visibility = '';
      el.classList.remove('is-waiting');
      el.animate(frames, { duration: ms, fill: 'both' }).onfinish = land;
      if (flight.fades) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, fill: 'backwards' });
      if (fx) toner.current.animate([{ filter: fx.tone[0] }, { filter: fx.tone[1] }], { duration: ms * 0.8, easing: 'ease-in', fill: 'both' });
      turner.current?.animate([{ transform: 'perspective(900px) rotateY(180deg)' }, { transform: 'perspective(900px) rotateY(0deg)' }], { duration: ms * 0.72, delay: ms * 0.06, easing: 'cubic-bezier(0.45, 0, 0.3, 1)', fill: 'both' });
      // Animation events wait for a drawn frame; a timer runs in a background tab too.
      landTimer = window.setTimeout(land, ms + 120);
    }, flight.at - performance.now());
    return () => {
      window.clearTimeout(setOff);
      window.clearTimeout(landTimer);
      landed = true;
    };
    // One flight, start to finish, whatever else changes meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flight]);

  const face = <CardView card={flight.card} size="md" scale={look.scale} faceDown={false} forceUpright showCounters={false} />;
  return createPortal(
    <div ref={mover} className="pile-flight is-waiting" style={{ filter: `drop-shadow(0 12px 14px rgba(0,0,0,0.5)) ${fx?.tint ?? ''}` }} aria-hidden="true">
      <div ref={toner}>
        {flight.from.back ? (
          <div ref={turner} className="pile-flight-turn">
            {face}
            <img className="pile-flight-back" src={CARD_BACK} alt="" />
          </div>
        ) : (
          face
        )}
      </div>
    </div>,
    document.body,
  );
}
