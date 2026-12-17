import type { Action } from './actions';
import type { CardInstance, GameState, LogEntry, PlayerId, TurnUse, ZoneName } from './types';

// The board operations the reducer and the card abilities (effects.ts) share:
// the log, zone order, drawing, the Dustrealm and paying. All of them edit
// the reducer's draft.

// The action reduce() is applying right now. Log entries take their id and
// time from it, never from the clock: state is rebuilt by replaying the log
// (on every dispatch locally, and on both clients online), so an entry has to
// come out the same on every replay and on both screens — otherwise the two
// players' logs disagree on times and the chat log re-keys every line on
// every action.
let applying: Action | null = null;

export function setApplying(action: Action | null) {
  applying = action;
  made = 0;
  banishedTokens.clear();
  movedCounters.clear();
}

// A token made inside a bigger action takes its id from that action, so it's
// the same card on every replay and on both screens.
let made = 0;
export function newTokenId(): string {
  made += 1;
  return `token_${applying?.id ?? 'x'}_${made}`;
}

/** Tokens the action being applied has banished: gone from the board like ones that died, but they didn't die. */
export const banishedTokens = new Set<string>();

/** Counters the action being applied has moved from card to card, by `${cardId}|${counter}`. */
export const movedCounters = new Map<string, number>();

/** This turn's tally for a player (GameState.turnUse), ready to write to. */
export function tallyOf(draft: GameState, player: PlayerId): TurnUse {
  return ((draft.turnUse ??= {})[player] ??= {});
}

export function pushLog(state: GameState, player: Action['player'] | null, message: string, kind: LogEntry['kind'] = 'action') {
  state.log.push({
    id: applying ? `log_${applying.id}_${state.log.length}` : `log_${state.log.length}`,
    timestamp: applying?.timestamp ?? 0,
    player,
    message,
    kind,
  });
}

export function playerName(state: GameState, id: Action['player']): string {
  return state.players[id]?.name ?? id;
}

export function cardsInZone(state: GameState, owner: string, zone: string): CardInstance[] {
  return Object.values(state.cards)
    .filter((c) => c.owner === owner && c.zone === zone)
    .sort((a, b) => a.zoneIndex - b.zoneIndex);
}

export function nextZoneIndex(state: GameState, owner: string, zone: string): number {
  const inZone = cardsInZone(state, owner, zone);
  return inZone.length === 0 ? 0 : Math.max(...inZone.map((c) => c.zoneIndex)) + 1;
}

// Piles render their lowest zoneIndex as the visible "top" card (see
// PileZone's `sorted[0]`), so a card newly moved onto one of them (drag-and-
// drop, right-click "Move to X") belongs on top — the most recently touched
// card, same as physically setting it down on a real pile — not buried at
// the bottom where nextZoneIndex would put it.
export function topZoneIndex(state: GameState, owner: string, zone: string): number {
  const inZone = cardsInZone(state, owner, zone);
  return inZone.length === 0 ? 0 : Math.min(...inZone.map((c) => c.zoneIndex)) - 1;
}

// The Chants zone is shared between both players (a single LIFO stack), so
// its ordering ignores owner entirely — unlike every other per-player zone.
export function nextSharedZoneIndex(state: GameState, zone: string): number {
  const inZone = Object.values(state.cards).filter((c) => c.zone === zone);
  return inZone.length === 0 ? 0 : Math.max(...inZone.map((c) => c.zoneIndex)) + 1;
}

/** Only permanents in play (and a Nexus Lord) can be exhausted — a card in
 * a hand, deck, pile or on the Chants stack can't, and drops any exhausted
 * state it had the moment it moves to one. */
export const TAPPABLE_ZONES = new Set<ZoneName>(['field', 'leylineRow', 'nexusLord']);

/** Moves up to `count` cards from the top of `player`'s deck into their hand; returns how many. */
export function drawCards(draft: GameState, player: PlayerId, count: number): number {
  const toDraw = cardsInZone(draft, player, 'deck').slice(0, count);
  const handIndexStart = nextZoneIndex(draft, player, 'hand');
  toDraw.forEach((c, i) => {
    const card = draft.cards[c.id];
    card.zone = 'hand';
    card.zoneIndex = handIndexStart + i;
    card.faceDown = false;
    card.exhausted = false;
  });
  if (toDraw.length) tallyOf(draft, player).drawn = (draft.turnUse?.[player]?.drawn ?? 0) + toDraw.length;
  return toDraw.length;
}

/** A card leaving play goes to its own player's hand, deck or pile, whoever controlled it. */
export function goHome(card: CardInstance) {
  if (!card.home) return;
  card.owner = card.home;
  delete card.home;
}

/** Put a card on top of its owner's Dustrealm (a token just ceases to exist). Returns false for a token. */
export function sendToDustrealm(draft: GameState, card: CardInstance): boolean {
  if (card.type === 'Token') {
    delete draft.cards[card.id];
    return false;
  }
  goHome(card);
  card.zoneIndex = topZoneIndex(draft, card.owner, 'dustrealm');
  card.zone = 'dustrealm';
  card.faceDown = false;
  card.exhausted = false;
  card.revealedTo = [];
  card.attachedTo = undefined;
  return true;
}

/**
 * Auto-pay: casting a spell (from the hand onto the field, the Chants stack
 * or a host) exhausts enough of the payer's Leylines to cover its cost,
 * first using up what they've already Channeled for it themselves
 * (TurnUse.channeled) — not Leylines that paid for an earlier card.
 */
export function payFor(draft: GameState, card: CardInstance, payer: PlayerId, by: Action['player']) {
  if (typeof card.cost !== 'number' || card.cost <= 0) return;
  let cost = card.cost;
  // Maerion's Edict: the next divine spell costs less.
  const less = card.affinity === 'Divinity' && card.type !== 'Leyline' ? (draft.turnUse?.[payer]?.divineLess ?? 0) : 0;
  if (less) {
    cost = Math.max(0, cost - less);
    delete draft.turnUse![payer]!.divineLess;
  }
  const { tapped, channeled } = payResonance(draft, payer, cost);
  if (tapped.length > 0 || channeled > 0) {
    pushLog(
      draft,
      by,
      `${playerName(draft, payer)} pays for ${card.name}: ${channeled ? `${channeled} already Channeled, ${tapped.length} more` : tapped.length} tapped (cost ${cost}${less ? `, ${less} less` : ''})`,
    );
  }
}

/** Can they cover this much Resonance: what they've Channeled and not spent, and ready Leylines? */
export function canPayResonance(state: GameState, payer: PlayerId, amount: number): boolean {
  const ready = cardsInZone(state, payer, 'leylineRow').filter((c) => !c.exhausted).length;
  return ready + (state.turnUse?.[payer]?.channeled ?? 0) >= amount;
}

/** Spends this much Resonance: what's already Channeled first, then ready Leylines. */
export function payResonance(draft: GameState, payer: PlayerId, cost: number): { tapped: string[]; channeled: number } {
  const leylines = cardsInZone(draft, payer, 'leylineRow');
  const use = draft.turnUse?.[payer];
  const channeled = Math.min(cost, use?.channeled ?? 0);
  if (use && channeled > 0) use.channeled! -= channeled;
  const shortfall = cost - channeled;
  // Basic Leylines (no rarity emblem — just plain "Channel 1", no
  // bespoke ability) get tapped before non-basic ones, which print
  // an activated ability the player might still want to use
  // manually later this turn. `.sort` is stable, so this only
  // reorders across the basic/non-basic split — zoneIndex order
  // (from cardsInZone above) is preserved within each group.
  const untapped = leylines.filter((c) => !c.exhausted);
  untapped.sort((a, b) => (a.rarity ? 1 : 0) - (b.rarity ? 1 : 0));
  const toTap = untapped.slice(0, shortfall);
  toTap.forEach((c) => {
    draft.cards[c.id].exhausted = true;
  });
  return { tapped: toTap.map((c) => c.id), channeled };
}

