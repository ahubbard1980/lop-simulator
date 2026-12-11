// Cards about to appear in a hand from somewhere on screen that isn't the
// deck — the opening-hand mulligan window (MulliganWindow.tsx) notes where
// each kept card is just before the hand takes them back, and Hand.tsx flies
// each one from there into its slot instead of the plain rise-in. Entries
// are used once.
export const handArrivals = new Map<string, DOMRect>();

/**
 * The gap between arriving cards' flights (Hand.tsx) and their sounds
 * (MulliganWindow.tsx): wide enough that six card sounds in a row are heard
 * as six.
 */
export const ARRIVE_STAGGER_MS = 120;

/**
 * Hand.tsx plays a sound per card drawn from the deck, except until
 * `quietUntil` (a performance.now() time): the Mulligan window sets it when
 * it plays the whole hand's sounds itself, replacement draws included, so
 * the two don't land on top of each other.
 */
export const drawSounds = { quietUntil: 0 };

/**
 * Set by the Mulligan window as it hands the opening hand back. Cards drawn
 * from the deck in that same moment are, first, a mulligan's replacements
 * (`replacements` of them), which fly in alongside the kept cards; any after
 * them (turn 1's Awaken draw, once both hands are settled) wait in Hand.tsx
 * until the kept cards and the replacements are all in.
 */
export const openingHandover: {
  player: string | null;
  at: number;
  kept: number;
  replacements: number;
  /** Once the handover is under way: whose hand is still taking it in, and until when (performance.now()). A draw landing before then — online, turn 1's draw comes whenever the other player keeps — waits for it too. */
  holdFor?: string;
  holdUntil?: number;
} = {
  player: null,
  at: 0,
  kept: 0,
  replacements: 0,
};
