import type { CardInstance, PlayerId } from '../engine/types';
import { DraggableCard } from './DraggableCard';
import { DroppableZone } from './DroppableZone';
import { ZoneCorners } from './ZoneCorners';
import { zoneDropId } from './dnd';
import { useGameStore } from '../engine/store';
import { canConcentrate } from '../engine/concentrate';
import { choosingLeyline, hasLeylineInHand, lateLeyline } from '../engine/leylineStep';
import { useFitScale } from './useFitScale';
import { useLandFlights } from './landFlight';
import { clickCard, inList, listed, usableNow } from './playCards';
import { BOARD_CARD_W, CARD_RATIO, LEYLINE_STACK_DX, LEYLINE_STACK_DY, boardCardScale, useBoardLayout } from './boardScale';

interface LeylineRowProps {
  player: PlayerId;
  cards: CardInstance[];
  viewer: PlayerId;
  isOpponent?: boolean;
  /** Leylines that would be auto-exhausted if the card currently being
   * dragged were dropped right now — see Board.tsx. */
  pendingPaymentLeylineIds?: Set<string>;
}

// Same-named leylines are grouped together first (so duplicates always sit
// next to each other), then each group is split into stacks of at most 2.
// Basic Leylines have no copy limit — a single name with a lot of copies
// used to fan out into one ever-taller column (161px + 16px per extra
// copy), and since leyline-row-zone only has a min-height, that genuinely
// grew the zone's layout box and pushed the hand down instead of just
// scaling (useFitScale's transform: scale() shrinks the visual size, not
// the box's contribution to layout). Capping stack depth at 2 bounds every
// column's height regardless of duplicate count; extra copies just spill
// into more 2-card columns, and the row still targets ~10 columns across
// before useFitScale starts shrinking it to fit.
const STACK_CAP = 2;

export function LeylineRow({ player, cards, viewer, isOpponent, pendingPaymentLeylineIds }: LeylineRowProps) {
  const dispatch = useGameStore((s) => s.dispatch);
  // In the Concentrate phase, the Leylines that can Concentrate stay lit
  // (glowing while ready, calmer once spent); everything else greys out.
  const concentrate = useGameStore((s) => s.state?.concentrate);
  const gameState = useGameStore((s) => (s.state?.concentrate ? s.state : undefined));
  const concentrateClass = (card: CardInstance) => {
    if (!concentrate || !gameState || !canConcentrate(gameState, card)) return '';
    if (!card.exhausted) return ' concentrate-ready';
    return concentrate.tapped.includes(card.id) ? ' concentrate-spent' : '';
  };

  // In the Leyline step, the row waits for this player's Leyline. In
  // Concentrate it does too if you have one left to play — only in your own
  // view, since it says there's a Leyline in your hand.
  const awaitingLeyline = useGameStore(
    (s) =>
      !!s.state &&
      (choosingLeyline(s.state, player) || (player === viewer && lateLeyline(s.state, player) && hasLeylineInHand(s.state, player))),
  );

  const sorted = cards.slice().sort((a, b) => a.zoneIndex - b.zoneIndex);
  const groupOrder: string[] = [];
  const groupsByName = new Map<string, CardInstance[]>();
  sorted.forEach((card) => {
    if (!groupsByName.has(card.name)) {
      groupsByName.set(card.name, []);
      groupOrder.push(card.name);
    }
    groupsByName.get(card.name)!.push(card);
  });

  const columns: CardInstance[][] = [];
  groupOrder.forEach((name) => {
    const groupCards = groupsByName.get(name)!;
    for (let i = 0; i < groupCards.length; i += STACK_CAP) {
      columns.push(groupCards.slice(i, i + STACK_CAP));
    }
  });

  const glows = useGameStore((s) => (s.state?.pending?.[0]?.stage === 'answer' && player === viewer ? listed(usableNow(s.state, player).ability) : ''));
  // Channeled and not yet spent (Comprehensive Rules 7.2).
  const pool = useGameStore((s) => (s.state?.scripted ? 0 : (s.state?.turnUse?.[player]?.channeled ?? 0)));
  const toggleTap = (card: CardInstance) => (e: React.MouseEvent) => {
    e.preventDefault();
    const { state } = useGameStore.getState();
    if (state && clickCard(state, viewer, card)) return;
    dispatch({ type: 'TAP_CARD', player: viewer, cardId: card.id, exhausted: !card.exhausted });
  };

  // A column with a lot of duplicate leylines fans out wide (LEYLINE_STACK_DX
  // per extra copy) — enough duplicate-heavy columns used to wrap onto a
  // second line and get clipped by this zone's fixed height. Shrinking
  // the whole row to fit on one line instead keeps every leyline visible.
  const { containerRef, contentRef, scale } = useFitScale<HTMLDivElement, HTMLDivElement>([columns.length]);
  useLandFlights(containerRef, cards);
  const { s } = useBoardLayout();
  const cardScale = boardCardScale('leyline', s);
  const cardW = BOARD_CARD_W.leyline * s;
  const cardH = cardW * CARD_RATIO;
  const dx = LEYLINE_STACK_DX * s;
  const dy = LEYLINE_STACK_DY * s;

  return (
    <DroppableZone id={zoneDropId(player, 'leylineRow')} className={`leyline-row-zone${awaitingLeyline ? ' ls-open' : ''}`}>
      <ZoneCorners />
      {pool > 0 && (
        <span className="resonance-pool" title="Channeled and not spent yet: used before any more Leylines are exhausted, and lost at the end of the turn">
          {pool} Resonance ready
        </span>
      )}
      <div ref={containerRef} className="leyline-row-measure">
        <div ref={contentRef} className="leyline-row" style={{ transform: `scale(${scale})`, gap: 10 * s }}>
          {columns.map((column) => (
            // Keyed by the stack's first card, not its position: a new stack
            // inserted earlier in the row would otherwise shift every later
            // stack's key and remount (and re-animate) cards that never moved.
            <div
              key={column[0].id}
              className="leyline-stack"
              style={{ width: cardW + (column.length - 1) * dx, height: cardH + (column.length - 1) * dy }}
            >
              {column.map((card, i) => (
                <DraggableCard
                  key={card.id}
                  card={card}
                  size="md"
                  scale={cardScale}
                  flipped180={isOpponent}
                  className={`leyline-card card-land${pendingPaymentLeylineIds?.has(card.id) ? ' leyline-pending-payment' : ''}${concentrateClass(card)}${inList(glows, card.id) ? ' is-usable' : ''}`}
                  style={{ position: 'absolute', left: i * dx, top: i * dy, zIndex: i }}
                  onClick={toggleTap(card)}
                  viewer={viewer}
                  // Basic Leylines (no rarity emblem) are just plain "Channel
                  // 1" mana sources, never a legal target for anything — only
                  // non-basic ones (which print a real ability) can sensibly
                  // be pointed at.
                  arrowButton={!!card.rarity}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </DroppableZone>
  );
}
