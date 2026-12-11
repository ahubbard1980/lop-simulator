import type { CardInstance, GameState, PlayerId } from './types';
import { CARD_DRAFTS_SNAPSHOT } from '../data/cardDraftsSnapshot';

// The counters a card can put on things, read from its rules text (both
// sides of a Nexus Lord): "put two Frost counters on it", "a -1/-1 Mutate
// counter", "Remove a Blood Counter". The right-click menu offers every
// counter the cards in this match that you know of can make (ContextMenu.tsx
// CounterPanel) — all of your own, and the opponent's you've seen — so a
// Frost Breath puts Frost on the menu, and a new card with a new counter
// shows up there without anything else to change. The opponent's unseen
// deck and hand stay out of it: their counters would give those away.

const COUNTER_IN_TEXT = /(\+1\/\+1|-1\/-1(?: Mutate)?|\b[A-Z][a-z]+)\s+[Cc]ounters?\b/g;

/** Capitalized words that open a sentence about counters rather than name one. */
const NOT_A_NAME = new Set([
  'A', 'An', 'Add', 'All', 'Any', 'Distribute', 'Each', 'Move', 'No', 'One', 'Put', 'Remove', 'That', 'The', 'These', 'Those', 'Three', 'Two', 'With',
]);

/** Spellings on cards that mean the same counter. */
const SAME_AS: Record<string, string> = {
  Addrenaline: 'Adrenaline',
  Acention: 'Ascension',
  Ascention: 'Ascension',
  // "If it has a Mutate counter" — the -1/-1 Mutate counter.
  Mutate: '-1/-1 Mutate',
};

/** Always on offer, whatever the decks: the stat counters every game uses. */
export const BASIC_COUNTERS = ['+1/+1', '-1/-1'];

export function countersInText(text: string | undefined): string[] {
  const found = new Set<string>();
  if (!text) return [];
  for (const m of text.matchAll(COUNTER_IN_TEXT)) {
    const name = SAME_AS[m[1]] ?? m[1];
    if (!NOT_A_NAME.has(name)) found.add(name);
  }
  return [...found];
}

export function countersOfCard(card: Pick<CardInstance, 'rulesText' | 'backRulesText'>): string[] {
  return [...new Set([...countersInText(card.rulesText), ...countersInText(card.backRulesText)])];
}

/** Basics, then -1/-1 Mutate, then the named ones A–Z. */
function ordered(names: Iterable<string>): string[] {
  const named = new Set(names);
  for (const b of BASIC_COUNTERS) named.delete(b);
  const mutate = named.delete('-1/-1 Mutate');
  return [...BASIC_COUNTERS, ...(mutate ? ['-1/-1 Mutate'] : []), ...[...named].sort((a, b) => a.localeCompare(b))];
}

let everyCounter: string[] | null = null;
/** Every counter any card in the game can make (a Lord's ability boxes included). */
export function allCounterKinds(): string[] {
  everyCounter ??= ordered(CARD_DRAFTS_SNAPSHOT.flatMap((e) => countersInText([...(e.nlBoxTexts ?? []), e.rulesText ?? ''].join('\n'))));
  return everyCounter;
}

// Recomputed only when the set of cards changes (a token arriving), not on
// every tap or move.
let cacheKey = '';
let cacheValue: string[] = BASIC_COUNTERS;

/** Can this player know of this card? Their own, or another's out in the open or shown to them. */
function known(card: CardInstance, viewer: PlayerId): boolean {
  if (card.owner === viewer || card.revealedTo.includes(viewer)) return true;
  return card.zone !== 'deck' && card.zone !== 'hand' && !card.faceDown;
}

/** Every counter the cards this player knows of can make, plus any already on a card: the basics, then -1/-1 Mutate, then the named ones A–Z. */
export function matchCounterKinds(state: GameState | null, viewer: PlayerId): string[] {
  if (!state) return BASIC_COUNTERS;
  const all = Object.values(state.cards);
  const onCards = all.flatMap((c) => Object.keys(c.counters).filter((k) => c.counters[k] > 0));
  const cards = all.filter((c) => known(c, viewer));
  const key = `${viewer}:${cards.map((c) => c.name).join('|')}:${onCards.join('|')}`;
  if (key === cacheKey) return cacheValue;
  cacheKey = key;
  cacheValue = ordered([...cards.flatMap(countersOfCard), ...onCards]);
  return cacheValue;
}
