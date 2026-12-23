import { create } from 'zustand';
import type { CardInstance, PlayerId } from '../engine/types';

// The order a player has put their hand in, by dragging cards about in it
// (Hand.tsx). It's how they like to hold their cards and nothing more: the
// game doesn't know, the other player isn't told, and nothing is sent. Kept
// for the visit, so refreshing mid-game doesn't undo it.

const KEY = 'lop-hand-order';
type Orders = Partial<Record<PlayerId, string[]>>;

const saved = (): Orders => {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '{}');
    if (!v || typeof v !== 'object') return {};
    return Object.fromEntries(Object.entries(v).filter(([, ids]) => Array.isArray(ids) && ids.every((id) => typeof id === 'string')));
  } catch {
    return {};
  }
};

export const useHandOrder = create<{ orders: Orders; setOrder: (player: PlayerId, ids: string[]) => void }>((set, get) => ({
  orders: saved(),
  setOrder: (player, ids) => {
    const orders = { ...get().orders, [player]: ids };
    set({ orders });
    try {
      sessionStorage.setItem(KEY, JSON.stringify(orders));
    } catch {
      /* private browsing: it lasts until the page closes */
    }
  },
}));

/** The hand as its player holds it: their own order first, and whatever has come in since at the end. */
export function arrange(cards: CardInstance[], order: string[] | undefined): CardInstance[] {
  if (!order?.length) return cards;
  const at = new Map(order.map((id, i) => [id, i]));
  // Sorting keeps ties as they were, so new cards stay in the order they came.
  return [...cards].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || 0);
}
