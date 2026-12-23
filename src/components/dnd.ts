import { pointerWithin, rectIntersection } from '@dnd-kit/core';
import type { Collision, CollisionDetection } from '@dnd-kit/core';
import { held } from './heldCard';

/**
 * How far a hand's drop area reaches toward the middle of the board, beyond
 * its visible band, as a fraction of the band's height. The band is short
 * (the cards hang past it) while the card being dragged is much taller and
 * centred on the cursor, so a card held visibly over the hand can have the
 * cursor just above the band — over the Leyline row. Letting go there should
 * put it back in the hand, not play it.
 */
const HAND_REACH = 0.6;

/**
 * A card in the hand is picked up while it's popped out, standing tall over
 * the Leyline row: hold it by its art and the cursor is already well outside
 * the hand. So a card picked up there is still in the hand, however far it's
 * slid sideways, until it has been lifted this far (a fraction of the band's
 * height) from where it was grabbed. Without this, rearranging your hand could
 * play a card.
 */
const HAND_LIFT = 0.4;

/** The hand whose (extended) drop area the pointer is in, if any. */
function handUnderPointer(args: Parameters<CollisionDetection>[0]): Collision | null {
  const p = args.pointerCoordinates;
  if (!p) return null;
  for (const container of args.droppableContainers) {
    const id = String(container.id);
    if (!id.startsWith('zone:') || !id.endsWith(':hand')) continue;
    const r = args.droppableRects.get(container.id);
    if (!r || r.width === 0) continue;
    if (p.x < r.left || p.x > r.right) continue;
    const reach = r.height * HAND_REACH;
    // Each hand sits on its own edge of the screen: reach up from the bottom one, down from the top one.
    const atBottom = r.top + r.height / 2 > window.innerHeight / 2;
    let top = atBottom ? r.top - reach : r.top;
    const mine = held.now && id === zoneDropId(held.now.owner, 'hand') ? held.now : null;
    if (mine && !mine.lifted && atBottom) {
      const liftedAt = Math.min(top, mine.startY - r.height * HAND_LIFT);
      if (p.y < liftedAt) mine.lifted = true;
      else top = liftedAt;
    }
    const bottom = atBottom ? r.bottom : r.bottom + reach;
    if (p.y >= top && p.y <= bottom) return { id: container.id, data: { droppableContainer: container, value: 0 } };
  }
  return null;
}

// Card-target droppables sit nested inside zone droppables (so a Sigil
// dropped onto a specific creature can attach instead of just entering the
// field). Prefer the smallest-area match under the pointer so a card target
// wins over its containing zone. A hand beats everything near it, though —
// see HAND_REACH.
export const cardAwareCollisionDetection: CollisionDetection = (args) => {
  const hand = handUnderPointer(args);
  if (hand) return [hand];
  const pointerCollisions = pointerWithin(args);
  if (pointerCollisions.length > 1) {
    const withArea = pointerCollisions.map((collision) => {
      const rect = args.droppableRects.get(collision.id);
      const area = rect ? rect.width * rect.height : Infinity;
      return { collision, area };
    });
    withArea.sort((a, b) => a.area - b.area);
    return [withArea[0].collision];
  }
  if (pointerCollisions.length === 1) return pointerCollisions;
  return rectIntersection(args);
};

export function zoneDropId(player: string, zone: string) {
  return `zone:${player}:${zone}`;
}

export function cardTargetId(cardId: string) {
  return `cardtarget:${cardId}`;
}

export function cardDragId(cardId: string) {
  return `card:${cardId}`;
}

export function parseZoneDropId(id: string): { player: string; zone: string } | null {
  if (typeof id !== 'string' || !id.startsWith('zone:')) return null;
  const [, player, zone] = id.split(':');
  return { player, zone };
}

export function parseCardTargetId(id: string): string | null {
  if (typeof id !== 'string' || !id.startsWith('cardtarget:')) return null;
  return id.slice('cardtarget:'.length);
}
