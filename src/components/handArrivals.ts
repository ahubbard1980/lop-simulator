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
