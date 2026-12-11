import type { CardInstance, PlayerId } from '../engine/types';

// Deck cards are stored face down, but you look at your own face up while
// your deck window (ZoneOverlay) or a peek (PeekOverlay) is open. Anything
// else that draws one of those cards — the hover preview, the card riding
// a drag — asks this, so it shows the same face you were looking at.
export function seesDeckCardFace(
  card: CardInstance,
  viewer: PlayerId,
  expandedZone: { player: PlayerId; zone: string } | null,
  peek: { player: PlayerId; cardIds: string[] } | null,
): boolean {
  if (card.zone !== 'deck' || card.owner !== viewer) return false;
  return (expandedZone?.zone === 'deck' && expandedZone.player === viewer) || !!peek?.cardIds.includes(card.id);
}
