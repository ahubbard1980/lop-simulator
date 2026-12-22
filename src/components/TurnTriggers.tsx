import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useGameStore } from "../engine/store";
import { useUIStore } from "../engine/uiStore";
import { useMultiplayerStore } from "../net/multiplayerStore";
import type { CardInstance, PlayerId } from "../engine/types";
import { SFX, playSfx, preloadSfx } from "../audio/sfx";
import { prefersReducedMotion } from "./landFlight";

// Start-of-turn triggers (engine/turnTriggers.ts), at the middle left of
// the board on the center divider. The player resolving now — Initiative
// first — sees each of their triggering cards float off the board into a
// stack here, each with a glowing border: click one and it does what it says
// (pending.ts startOfTurn) and dissolves. When the last is gone the other player's float in, and
// when theirs are gone too the Action Phase begins (Pass is held till then).
//
// They wait for the new turn to settle — the TURN banner (TurnFx, 2.1s)
// and the draw — and float in as the banner fades. They sit just right of
// the deck piles.
//
// The pictures are plain images, not CardViews: a CardView carries the
// card's data-card-id, and arrows find cards by it.

/** After New Turn, as TurnFx's banner fades. */
const ARRIVE_AFTER_MS = 1900;
const FLY_MS = 620;
const FLY_STAGGER_MS = 110;
/** The flare of one that's clicked, before it resolves where it is or goes on the stack (ChantsZone.tsx). */
const RESOLVE_MS = 200;

function imageOf(card: CardInstance): string | undefined {
  // Turned face down or gone back to hand/deck since it was queued: no peeking.
  if (card.faceDown || card.zone === "hand" || card.zone === "deck")
    return undefined;
  return card.zone === "nexusLord" && card.isFlipped
    ? (card.backImageUrl ?? card.imageUrl)
    : card.imageUrl;
}

export function TurnTriggers() {
  const queue = useGameStore((s) => s.state?.turnTriggers);
  const cards = useGameStore((s) => s.state?.cards);
  const players = useGameStore((s) => s.state?.players);
  const dispatch = useGameStore((s) => s.dispatch);
  const viewer = useUIStore((s) => s.activeViewer);
  const mySeat = useMultiplayerStore((s) => s.mySeat);
  const soloSeat = useUIStore((s) => s.soloSeat);
  const turn = useGameStore((s) => s.state?.turn ?? 0);
  useEffect(() => preloadSfx(SFX.cardLand), []);

  // Hold a new turn's triggers until it has settled. Ones already waiting
  // when you arrive (a reload, catching up online) show at once.
  const pending = !!queue?.length;
  // One of them is asking something: the rest wait out of the way.
  const asking = useGameStore((s) => !!s.state?.pending?.length);
  const [heldTurn, setHeldTurn] = useState<number | null>(null);
  const seen = useRef<{ turn: number; pending: boolean } | null>(null);
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { turn, pending };
    if (!pending || !before || before.turn === turn) return;
    const net = useMultiplayerStore.getState();
    if (net.mySeat !== null && !net.synced) return;
    setHeldTurn(turn);
    const t = window.setTimeout(() => setHeldTurn(null), ARRIVE_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [turn, pending]);

  // Just right of the deck piles, whatever the board's size.
  const rootRef = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<number | null>(null);
  const show = pending && heldTurn !== turn;
  useLayoutEffect(() => {
    if (!show) return;
    const measure = () => {
      const divider = rootRef.current?.parentElement;
      const piles = document.querySelector(
        ".player-area:not(.player-area-opponent) .pile-column",
      );
      if (!divider || !piles) return;
      const gap =
        14 *
        (parseFloat(getComputedStyle(divider).getPropertyValue("--bs")) || 1);
      setLeft(
        Math.round(
          piles.getBoundingClientRect().right -
            divider.getBoundingClientRect().left +
            gap,
        ),
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [show]);

  if (!show || !queue || !cards) return null;
  const resolver = queue[0].player;
  const now = queue.filter((t) => t.player === resolver && cards[t.cardId]);
  const waiting = queue.filter((t) => t.player !== resolver).length;
  // Online, only the resolving player clicks theirs off; at one screen, whoever's
  // there (but in the tutorial Khaz resolves their own).
  const canResolve =
    (mySeat === null && !soloSeat) || viewer === resolver;
  const name = (p: PlayerId) =>
    p === viewer ? "You" : (players?.[p]?.name ?? "Opponent");
  const other = resolver === "p1" ? "p2" : "p1";

  return (
    <div
      ref={rootRef}
      className={`turn-triggers${canResolve ? "" : " is-watching"}${asking ? " is-aside" : ""}`}
      style={left !== null ? { left } : undefined}
      role="region"
      aria-label="Start-of-turn triggers"
    >
      <div className="turn-triggers-plate">
        <span className="turn-triggers-title">Start of Turn</span>
        <span className="turn-triggers-who">
          {canResolve
            ? `${name(resolver)} — click ${now.length === 1 ? "it" : `each of these ${now.length}`} to resolve`
            : `${name(resolver)} ${resolver === viewer ? "are" : "is"} resolving…`}
        </span>
        {waiting > 0 && (
          <span className="turn-triggers-next">
            Then {name(other)}: {waiting}
          </span>
        )}
      </div>
      {/* Keyed by whose go it is, so the next player's cards fly in fresh —
          and only once the stack's place is measured, so they fly to it. */}
      {left !== null && (
        <TriggerStack
          key={resolver}
          cards={now.map((t) => cards[t.cardId])}
          canResolve={canResolve}
          onResolve={(id) =>
            dispatch({
              type: "RESOLVE_TRIGGER",
              player: viewer,
              cardId: id,
              turn,
            })
          }
        />
      )}
    </div>
  );
}

function TriggerStack({
  cards,
  canResolve,
  onResolve,
}: {
  cards: CardInstance[];
  canResolve: boolean;
  onResolve: (id: string) => void;
}) {
  const [leaving, setLeaving] = useState<string[]>([]);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const flown = useRef(new Set<string>());
  const setHovered = useUIStore((s) => s.setHoveredCard);

  // Each card floats in from where it sits on the board (once).
  useLayoutEffect(() => {
    const net = useMultiplayerStore.getState();
    const quiet =
      prefersReducedMotion() || (net.mySeat !== null && !net.synced);
    let landed = 0;
    cards.forEach((card) => {
      const el = refs.current.get(card.id);
      if (!el || flown.current.has(card.id)) return;
      flown.current.add(card.id);
      if (quiet) return;
      const src = [
        ...document.querySelectorAll(`[data-card-id="${card.id}"]`),
      ].find((n) => !n.closest(".turn-triggers"));
      const to = el.getBoundingClientRect();
      const i = landed++;
      if (!src || to.width === 0) {
        el.animate(
          [
            { opacity: 0, transform: "scale(0.8)" },
            { opacity: 1, transform: "none" },
          ],
          {
            duration: 380,
            delay: i * FLY_STAGGER_MS,
            easing: "ease-out",
            fill: "backwards",
          },
        );
        return;
      }
      const from = src.getBoundingClientRect();
      const dx = from.left + from.width / 2 - (to.left + to.width / 2);
      const dy = from.top + from.height / 2 - (to.top + to.height / 2);
      const k = from.width / to.width;
      el.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px) scale(${k})`,
            opacity: 0.4,
            filter: "brightness(1.8)",
          },
          { offset: 0.7, opacity: 1, filter: "brightness(1.25)" },
          { transform: "none", opacity: 1, filter: "none" },
        ],
        {
          duration: FLY_MS,
          delay: i * FLY_STAGGER_MS,
          easing: "cubic-bezier(0.25, 0.8, 0.3, 1)",
          fill: "backwards",
        },
      );
    });
    if (landed > 0)
      window.setTimeout(() => playSfx(SFX.cardLand), FLY_MS * 0.7);
  }, [cards]);

  const resolve = (id: string) => {
    if (!canResolve || leaving.includes(id)) return;
    setLeaving((l) => [...l, id]);
    setHovered(null);
    playSfx(SFX.click);
    window.setTimeout(
      () => {
        onResolve(id);
        // Resolved, it's gone. If it couldn't be yet (one clicked just before
        // it is asking something), or it comes back (undo), it can be clicked again.
        setLeaving((l) => l.filter((x) => x !== id));
      },
      prefersReducedMotion() ? 0 : RESOLVE_MS,
    );
  };

  return (
    <div className="turn-triggers-stack">
      {cards.map((card) => (
        <button
          key={card.id}
          ref={(el) => {
            if (el) refs.current.set(card.id, el);
            else refs.current.delete(card.id);
          }}
          type="button"
          data-tray-card={card.id}
          className={`turn-trigger${leaving.includes(card.id) ? " is-resolving" : ""}${card.zone === "nexusLord" ? " is-lord" : ""}`}
          disabled={!canResolve}
          title={
            canResolve
              ? `${card.name} — click to resolve`
              : card.name
          }
          onClick={() => resolve(card.id)}
          onPointerEnter={() => setHovered(card.id)}
          onPointerLeave={() => setHovered(null)}
        >
          {imageOf(card) ? (
            <img src={imageOf(card)} alt={card.name} draggable={false} />
          ) : (
            <span className="turn-trigger-name">{card.name}</span>
          )}
          <span className="turn-trigger-sweep" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
