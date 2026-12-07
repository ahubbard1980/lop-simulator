import { useMemo } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import type { HandReveal, PlayerId } from '../engine/types';
import { useMultiplayerStore } from '../net/multiplayerStore';

// Who sees the revealed-hand window (RevealedHandWindow.tsx): online, only
// the player the hand was revealed to; locally, whoever is at the screen.
// Shared with PlayerArea, which leaves those cards out of the hand while
// they're up in the window.

export const useNetCatchingUp = () => useMultiplayerStore((s) => s.mySeat !== null && !s.synced);
export const useOnline = () => useMultiplayerStore((s) => s.mySeat !== null);

/** The reveal this client shows the window for, if any. */
export function useShownReveal(): HandReveal | null {
  const viewer = useUIStore((s) => s.activeViewer);
  const reveal = useGameStore((s) => s.state?.handReveal) ?? null;
  const online = useOnline();
  const catchingUp = useNetCatchingUp();
  if (!reveal || catchingUp) return null;
  return !online || reveal.to === viewer ? reveal : null;
}

/** Cards of `player`'s hand that are up in the revealed-hand window on this screen (so the hand leaves them out). */
export function useCardsInRevealWindow(player: PlayerId): Set<string> | null {
  const reveal = useShownReveal();
  return useMemo(() => (reveal && reveal.from === player ? new Set(reveal.cardIds) : null), [reveal, player]);
}
