// The online match protocol's version: both clients replay the same action
// log through their own copy of reduce(), so they only stay in step if that
// reducer behaves identically on both. Bump this whenever reduce() would
// produce a different state for the same log (a new action type, a changed
// rule), or whenever the shape of what's relayed changes. Clients announce
// it to each other (src/net/matchSync.ts) and warn when they differ, instead
// of drifting apart silently.
export const ENGINE_PROTOCOL = 5;
