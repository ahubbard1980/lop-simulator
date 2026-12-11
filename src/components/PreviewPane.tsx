import { useEffect, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { CardView, getCardDims } from './CardView';
import { seesDeckCardFace } from './deckView';

const PREVIEW_SIZE = 'xl' as const;
const PREVIEW_SCALE = 1.21; // 'xl' × 1.1, then another 10% for readability
// Distance from the cursor tip to the card's near edge — far enough that
// the pointer itself doesn't sit on top of the preview it just triggered.
const CURSOR_OFFSET = 20;
// Everywhere except hand cards, the preview waits this long before showing
// — sweeping the cursor across a crowded field/leyline row used to flash a
// new preview on every card it passed over. Hand cards skip the delay since
// they're the one place you're usually hovering with intent to actually
// read the card (deciding what to play), not just passing through.
const HOVER_DELAY_MS = 490;

// A floating popup instead of a permanently-visible sidebar box — only
// appears while a card is hovered, following the cursor (offset so the
// pointer doesn't sit on top of it) instead of pinned to a fixed corner,
// which used to sit right over the Chat/Log panel. Flips to whichever side
// of the cursor still fits on screen instead of running off the edge.
// `pointer-events: none` means it can never itself intercept a click or
// block a drag underneath it.
export function PreviewPane() {
  const hoveredCardId = useUIStore((s) => s.hoveredCardId);
  const hoveredCard = useGameStore((s) => (hoveredCardId ? s.state?.cards[hoveredCardId] : undefined));
  const activeViewer = useUIStore((s) => s.activeViewer);
  // Hand cards don't use this preview: your own hand pops the hovered card
  // out to a readable size in place (see Hand.tsx), and an opponent's hand
  // card is only ever previewed once it's been revealed to you.
  // Nor does a Nexus Lord: it pops out in place too (LordZoom.tsx).
  // While you're choosing your opening hand, though, your hand is shown in
  // the mulligan window (MulliganWindow.tsx), which has no pop-out of its
  // own — those cards get this preview like any card on the board.
  const choosingOpeningHand = useGameStore((s) => s.state?.players[activeViewer]?.mulligan === 'pending');
  const skipHandCard =
    hoveredCard?.zone === 'nexusLord' ||
    (hoveredCard?.zone === 'hand' &&
      !(choosingOpeningHand && hoveredCard.owner === activeViewer) &&
      (hoveredCard.owner === activeViewer || !hoveredCard.revealedTo.includes(activeViewer)));
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [displayedId, setDisplayedId] = useState<string | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => setPos({ x: e.clientX, y: e.clientY });
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  useEffect(() => {
    if (!hoveredCardId || skipHandCard) {
      setDisplayedId(null);
      return;
    }
    if (hoveredCard?.zone === 'hand') {
      setDisplayedId(hoveredCardId);
      return;
    }
    const timer = setTimeout(() => setDisplayedId(hoveredCardId), HOVER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hoveredCardId, hoveredCard?.zone, skipHandCard]);

  const card = useGameStore((s) => (displayedId ? s.state?.cards[displayedId] : undefined));
  // A card in your deck window or a peek shows its front here too.
  const expandedZone = useUIStore((s) => s.expandedZone);
  const peek = useUIStore((s) => s.peek);

  if (!card) return null;

  const { w, h } = getCardDims(PREVIEW_SIZE, PREVIEW_SCALE);
  let left = pos.x + CURSOR_OFFSET;
  let top = pos.y + CURSOR_OFFSET;
  if (left + w > window.innerWidth) left = pos.x - CURSOR_OFFSET - w;
  if (top + h > window.innerHeight) top = pos.y - CURSOR_OFFSET - h;
  left = Math.max(4, left);
  top = Math.max(4, top);

  return (
    <div className="hover-preview" style={{ left, top }}>
      <CardView
        card={card}
        size={PREVIEW_SIZE}
        scale={PREVIEW_SCALE}
        showCounters={false}
        forceUpright
        faceDown={seesDeckCardFace(card, activeViewer, expandedZone, peek) ? false : undefined}
      />
    </div>
  );
}
