// Cards about to appear in a hand from somewhere on screen that isn't the
// deck — the opening-hand mulligan window (MulliganWindow.tsx) notes where
// each kept card is just before the hand takes them back, and Hand.tsx flies
// each one from there into its slot instead of the plain rise-in. Entries
// are used once.
export const handArrivals = new Map<string, DOMRect>();
