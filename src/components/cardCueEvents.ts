import { playCue } from '../audio/cardCues';
import type { CardInstance } from '../engine/types';
import { watchGame } from '../engine/store';
import { useMultiplayerStore } from '../net/multiplayerStore';

// When a card's own sound (audio/cardCues.ts) plays as it comes into play: on
// touching down. landFlight.ts says when that is; a card that never flies
// (reduced motion, off screen) is heard after a moment anyway.

const LANDS_WITHIN_MS = 2200;
const landing = new Map<string, number>();

/** It has touched down. */
export function cardLanded(card: CardInstance) {
  const timer = landing.get(card.id);
  if (timer === undefined) return;
  window.clearTimeout(timer);
  landing.delete(card.id);
  playCue(card.name, true);
}

/** Played: from the hand, or off the stack, into play. */
export const wasPlayed = (was: CardInstance | undefined, now: CardInstance) =>
  (was?.zone === 'hand' || was?.zone === 'chants') && (now.zone === 'field' || now.zone === 'leylineRow') && !now.faceDown && !now.id.startsWith('token_');

export const watchCardsPlayed = () =>
  watchGame('card sounds', (st, prev) => {
    const cur = st.state?.cards;
    const old = prev.state?.cards;
    if (!cur || !old || cur === old) return;
    // Undone, not played (online, pointer never moves).
    if (st.pointer < prev.pointer) return;
    const net = useMultiplayerStore.getState();
    if (net.mySeat !== null && !net.synced) return;
    Object.values(cur).forEach((c) => {
      if (cur[c.id] === old[c.id] || !wasPlayed(old[c.id], c)) return;
      window.clearTimeout(landing.get(c.id));
      landing.set(c.id, window.setTimeout(() => cardLanded(c), LANDS_WITHIN_MS));
    });
  });
