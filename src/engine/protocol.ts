// The online match protocol's version: both clients replay the same action
// log through their own copy of reduce(), so they only stay in step if that
// reducer behaves identically on both. Bump this whenever reduce() would
// produce a different state for the same log (a new action type, a changed
// rule), or whenever the shape of what's relayed changes. Clients announce
// it to each other (src/net/matchSync.ts) and warn when they differ, instead
// of drifting apart silently.
// 7: Awaken (New Turn readies everything, Lords included, and both players
// draw), the opening-hand draw, the Concentrate phase, start-of-turn triggers.
// 8: taking an action passes the Action on its own (Back Up takes it back);
// an empty pass passes for the turn, and the other player's pass after it
// begins Concentrate; Armaments attach; attachments fall off a host that
// leaves play; casting onto a host pays for the card.
// 9: changing a life total, or moving a Chant from the stack to the
// Dustrealm, doesn't pass the Action, or make a pass not empty.
// 10: no auto-pass (and no Back Up out of one): players pass by hand. Only
// playing a card, exhausting a non-Leyline, or spending Focus makes a pass
// not empty; everything else is bookkeeping.
// 11: the start-of-turn Leyline step (leylineStep.ts) between the draw and
// the start-of-turn triggers; DECLINE_LEYLINE.
// 12: Concentrate takes both players passing in a row without acting; an
// empty pass no longer passes for the turn, and acting clears it.
// 13: the state keeps the Leyline each player has played this turn
// (leylinePlayed), so one can still be played in the Concentrate phase.
// 14: creatures with Prepared enter the field ready, like those with Rush.
// 15: a player with nothing left to do isn't passed the Action, and passing
// to one already shown that way begins Concentrate (options.ts); STILL_ACTING.
// Auto-pay no longer counts Leylines already spent on an earlier card.
// 16: Nexus Lords' abilities (pending.ts): using them, answering them, their
// triggers and Ascension; "until end of turn" changes and damage, cleared as
// the turn ends; a Frosted permanent loses a counter instead of readying; an
// Edict rules out Concentrating; LEARN and SIPHON.
// 17: cards play themselves (engine/rules): casting, the stack, activated and
// triggered abilities, state-based checks and combat; Channeled Resonance
// lasts the turn; a hand is discarded down to 6 as the turn ends.
// 18: a Nexus Lord's ability no one is asked about is kept in the record of
// what has resolved (GameState.resolved), like one that was answered.
// 19: a move that isn't one, or that the rules trip over, is skipped by both
// clients (valid.ts, reducer.ts reduceLog); CLAIM_WIN; a player's Lord ability
// changes since 18. The published cards count as rules too (cardData.ts).
// 20: moving a counter onto a creature counts as putting it there: Fraela's
// Ascension, and Ixil when a Mutate counter moves.
//
// A match carries on across an update (net/matchHandshake.ts carryOver): the
// board as the last version left it becomes the start of a new epoch. So a
// change to the shape of GameState has to cope with a board without it.
export const ENGINE_PROTOCOL = 20;
