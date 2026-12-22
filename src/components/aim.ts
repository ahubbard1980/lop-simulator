import type { Pending } from '../engine/types';
import type { AimFrom } from '../engine/uiStore';

// Choosing cards on the board with an arrow following the pointer
// (AbilityPrompt.tsx, CombatBar.tsx, ArrowLayer.tsx): where the pointer is,
// what the arrow comes from, and what a click on the board means.

/** Where the pointer was last seen, and whether that's on a card that can be chosen. */
export const pointer: { x: number; y: number; onLegal: boolean; seen: boolean } = { x: 0, y: 0, onLegal: false, seen: false };
if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointermove',
    (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.seen = true;
      pointer.onLegal = e.target instanceof Element && !!e.target.closest('.is-mark-legal');
    },
    true,
  );
}

/**
 * Which thing on the stack this is, for as long as it's there. The engine
 * renames an item each time it asks something ("…#2"), so a stale answer
 * can't land on the next question; on screen it's the same thing throughout.
 */
export const stableId = (id: string) => id.split('#')[0];

/** A Nexus Lord's ability shows on the stack while what it's aimed at is chosen, before it's really there. */
export const AIM_KEY = 'aim:';
export const aimKey = (cardId: string, ability: string) => `${AIM_KEY}${cardId}:${ability}`;

/** What this item's arrow comes from. Nothing, for what isn't on the stack (the hand limit). */
export function aimFromItem(item: Pending): AimFrom | undefined {
  if (item.doing?.kind === 'note' || item.doing?.kind === 'window') return undefined;
  const card = item.doing?.source?.id ?? item.cardId;
  return { stack: item.doing?.kind === 'spell' && !item.doing.copy ? item.cardId : stableId(item.id), card };
}

/** Has it landed: not on its way to its place, nor waiting to set off (ChantsZone.tsx, landFlight.ts). */
const settled = (el: Element) =>
  getComputedStyle(el).visibility !== 'hidden' &&
  !el.getAnimations().some((a) => a.playState !== 'finished' && a.effect instanceof KeyframeEffect && a.effect.getKeyframes().some((k) => 'transform' in k));

export function aimElement(from: AimFrom): Element | null {
  // On the stack, it's from there and nowhere else: not from the card it comes off, while it's on its way.
  if (from.stack) {
    const slot = document.querySelector(`.stack-line [data-stack-id="${CSS.escape(from.stack)}"]`);
    return slot && settled(slot) ? slot : null;
  }
  return from.card ? (Array.from(document.querySelectorAll(`[data-card-id="${CSS.escape(from.card)}"]`)).find((e) => e.closest('.player-area') && !e.closest('.pile-zone')) ?? null) : null;
}

/** Clicks here are never a choice on the board. */
const CONTROLS = '.ability-prompt, .context-menu, .zone-overlay, .lord-menu, .action-slot';
/** Nor do clicks here mean "never mind": there's something else to click, or to read. (On the stack they do.) */
const NOT_ASIDE = 'button, a, input, textarea, label, .nexus-lord-counters, .pile-zone, .turn-triggers';

/**
 * Sends each left click on the board here, before anything else hears it.
 * `aside`: it was a plain click (pressed and let go in one place, since this
 * began: not the end of the drag that played the card) somewhere on the board
 * with nothing of its own to do. Returns what stops it.
 */
export function onBoardClicks(handle: (e: MouseEvent, cardId: string | undefined, aside: boolean) => void): () => void {
  let pressed: { x: number; y: number } | null = null;
  const onDown = (e: PointerEvent) => {
    pressed = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  };
  const onClick = (e: MouseEvent) => {
    const from = pressed;
    pressed = null;
    const t = e.target instanceof Element ? e.target : null;
    if (e.button !== 0 || !t || t.closest(CONTROLS)) return;
    const still = !!from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 8;
    handle(e, t.closest('[data-card-id]')?.getAttribute('data-card-id') ?? undefined, still && !!t.closest('.board-play-surface') && !t.closest(NOT_ASIDE));
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('click', onClick, true);
  return () => {
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('click', onClick, true);
  };
}
