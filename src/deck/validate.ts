import type { Affinity } from '../data/affinities';
import type { Deck } from './types';
import { SPLASH_FREE_AFFINITY, getUniversalCardIndex, isBasicLeyline, printedKey } from './cardPool';

// Total deck size is fixed at 50, but the mix between spells and Leylines
// isn't — any combination of creatures/chants/enchantments/leylines that
// respects the other rules (copy limits, splash affinity) is legal. The
// exact 30/20 split only applies to the randomly-generated decks local
// Goldfish/Hotseat use (see engine/initialState.ts buildPlayerCards), not
// to player-built decks here.
export const DECK_TARGET = 50;
export const MAX_COPIES = 3;

export interface DeckValidation {
  valid: boolean;
  errors: string[];
  spellCount: number;
  leylineCount: number;
  totalCount: number;
}

export function validateDeck(deck: Deck): DeckValidation {
  const errors: string[] = [];

  if (!deck.affinity) errors.push('Choose a Nexus Lord to set this deck\'s affinity.');
  if (!deck.nexusLordName) errors.push('This deck needs a Nexus Lord.');

  const index = getUniversalCardIndex();

  let spellCount = 0;
  let leylineCount = 0;
  // Spells may come from the Nexus Lord's affinity plus at most one splash —
  // Leylines and Prismatic spells are exempt (see getSplashAffinity).
  const spellAffinities = new Set<Affinity>();

  // Copy limits apply per printed card, across all of its arts.
  const copiesByPrinted = new Map<string, { name: string; count: number }>();

  for (const entry of deck.entries) {
    const card = index.get(entry.key);
    if (!card) {
      errors.push(`"${entry.key}" isn't a printed card.`);
      continue;
    }
    if (!isBasicLeyline(card)) {
      const printed = printedKey(card);
      const tally = copiesByPrinted.get(printed) ?? { name: card.name, count: 0 };
      tally.count += entry.count;
      copiesByPrinted.set(printed, tally);
    }
    if (card.type === 'Leyline') {
      leylineCount += entry.count;
    } else {
      spellCount += entry.count;
      spellAffinities.add(card.affinity);
    }
  }

  copiesByPrinted.forEach(({ name, count }) => {
    if (count > MAX_COPIES) errors.push(`${name}: only ${MAX_COPIES} copies allowed (has ${count}).`);
  });

  if (deck.affinity) spellAffinities.delete(deck.affinity);
  spellAffinities.delete(SPLASH_FREE_AFFINITY); // Prismatic never counts as a splash

  if (spellAffinities.size > 1) {
    errors.push(`Spells can only come from your Nexus Lord's affinity plus one splash — found extra: ${[...spellAffinities].join(', ')}.`);
  }

  const totalCount = spellCount + leylineCount;
  if (totalCount !== DECK_TARGET) errors.push(`Deck needs exactly ${DECK_TARGET} cards (has ${totalCount}).`);

  return {
    valid: errors.length === 0,
    errors,
    spellCount,
    leylineCount,
    totalCount,
  };
}
