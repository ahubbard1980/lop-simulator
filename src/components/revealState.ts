import { useMemo } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { liveRevealIds } from '../engine/reducer';
import type { HandReveal, PlayerId } from '../engine/types';
import { useMultiplayerStore } from '../net/multiplayerStore';

// Who sees the revealed-hand window (RevealedHandWindow.tsx): online, only
// the player the hand was revealed to; locally, whoever is at the screen.
// Shared with PlayerArea, which leaves those cards out of the hand while
// they're up in the window.

export const useNetCatchingUp = () => useMultiplayerStore((s) => s.mySeat !== null && !s.synced);
export const useOnline = () => useMultiplayerStore((s) => s.mySeat !== null);

export interface LiveReveal {
  reveal: HandReveal;
  /** liveRevealIds — never empty: a reveal with nothing left in it is over. */
  ids: string[];
}

/**
 * The game's open hand reveal, if any of it is still live (the reducer
 * already prunes it after every action — this also covers a game state
 * saved before it did).
 */
export function useLiveReveal(): LiveReveal | null {
  const reveal = useGameStore((s) => s.state?.handReveal);
  const cards = useGameStore((s) => s.state?.cards);
  return useMemo(() => {
    if (!reveal || !cards) return null;
    const ids = liveRevealIds(reveal, cards);
    return ids.length > 0 ? { reveal, ids } : null;
  }, [reveal, cards]);
}

/** The reveal this client shows the window for, if any. */
export function useShownReveal(): LiveReveal | null {
  const viewer = useUIStore((s) => s.activeViewer);
  const live = useLiveReveal();
  const online = useOnline();
  const catchingUp = useNetCatchingUp();
  if (!live || catchingUp) return null;
  return !online || live.reveal.to === viewer ? live : null;
}

/** Cards of `player`'s hand that are up in the revealed-hand window on this screen (so the hand leaves them out). */
export function useCardsInRevealWindow(player: PlayerId): Set<string> | null {
  const shown = useShownReveal();
  return useMemo(() => (shown && shown.reveal.from === player ? new Set(shown.ids) : null), [shown, player]);
}
