import type { CardInstance, PlayerId } from '../engine/types';
import { useGameStore } from '../engine/store';

/** Cards this player put on top or bottom of a deck since `since` (ms), by id — the last placement of each wins.
 * With `shuffled`, cards shuffled in count too (as 'shuffle'). Reads the actions applied to the board now. */
export function placedSince(since: number, viewer: PlayerId, shuffled = false): Map<string, 'top' | 'bottom' | 'shuffle'> {
  const s = useGameStore.getState();
  const actions = s.netMode ? [...s.confirmedLog.map((row) => row.action), ...s.pendingActions] : s.log.slice(0, s.pointer);
  const placed = new Map<string, 'top' | 'bottom' | 'shuffle'>();
  for (const a of actions) {
    if (a.type !== 'MOVE_TO_DECK' || a.player !== viewer || a.timestamp < since) continue;
    if (a.position === 'shuffle' && !shuffled) placed.delete(a.cardId);
    else placed.set(a.cardId, a.position);
  }
  return placed;
}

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
