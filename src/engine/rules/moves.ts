import { goHome, newTokenId, nextZoneIndex, playerName, pushLog, sendToDustrealm, topZoneIndex, banishedTokens } from '../boardOps';
import { tokenOptionsFor } from '../cardEffects';
import { isCreature } from '../creatureTypes';
import { comesReady, keywordsOf } from '../stats';
import type { CardInstance, GameState, PlayerId } from '../types';
import { sacrificeInstead } from './lasting';
import { staticsIn } from './statics';

// Cards changing places: onto the field, back to a hand, out of the game and
// back. Every way a card moves on its own goes through here or boardOps.ts.

/** What a card was while it was in play doesn't come with it when it leaves. */
export function forget(card: CardInstance) {
  card.counters = {};
  card.attachedTo = undefined;
  card.exhausted = false;
  card.faceDown = false;
  card.revealedTo = [];
  for (const k of ['temp', 'damage', 'types', 'keywords', 'frostBy', 'venomed', 'hurtBy', 'attackedTurn', 'chosen', 'became', 'arrivedTurn', 'resonanceLocked', 'came', 'marks', 'cursed', 'used', 'spent'] as const) delete card[k];
}

/** Puts a card onto the field (or the Leyline Row) under this player's control, ready or exhausted as its text has it. */
export function enterField(draft: GameState, card: CardInstance, player: PlayerId, opts: { exhausted?: boolean; came?: CardInstance['came']; host?: string; counter?: string } = {}) {
  if (card.owner !== player) {
    card.home ??= card.owner;
    card.owner = player;
  }
  forget(card);
  delete card.heldBy;
  const zone = card.type === 'Leyline' ? 'leylineRow' : 'field';
  card.zoneIndex = nextZoneIndex(draft, player, zone);
  card.zone = zone;
  card.arrivedTurn = draft.turn;
  if (opts.came) card.came = opts.came;
  if (opts.host) card.attachedTo = opts.host;
  for (const s of staticsIn(card.rulesText)) if (typeof s.enters === 'object') card.counters[s.enters.counters[0]] = s.enters.counters[1];
  if (opts.counter) card.counters[opts.counter] = (card.counters[opts.counter] ?? 0) + 1;
  if (zone === 'leylineRow') {
    card.exhausted = !!opts.exhausted || card.entersReady === false;
    card.resonanceLocked = card.exhausted;
  } else if (isCreature(card)) card.exhausted = !!opts.exhausted || !comesReady(draft, card, opts.came?.opener);
  else card.exhausted = !!opts.exhausted || /This enters(?: the field)? exhausted/i.test(card.rulesText ?? '');
}

/** Back to its owner's hand. A token just goes. */
export function toHand(draft: GameState, card: CardInstance, locked = false) {
  if (card.type === 'Token') {
    banishedTokens.add(card.id);
    delete draft.cards[card.id];
    return;
  }
  goHome(card);
  forget(card);
  card.zoneIndex = nextZoneIndex(draft, card.owner, 'hand');
  card.zone = 'hand';
  if (locked) card.lockedTurn = draft.turn;
}

/** Out of the game — until the card named in `until` leaves play, or (with 'turn') the turn ends. */
export function banish(draft: GameState, card: CardInstance, until?: string) {
  if (card.type === 'Token') {
    banishedTokens.add(card.id);
    delete draft.cards[card.id];
    return;
  }
  goHome(card);
  forget(card);
  card.zoneIndex = topZoneIndex(draft, card.owner, 'banished');
  card.zone = 'banished';
  if (until) card.heldBy = until;
}

/** Brings back what was banished only until now. True if anything came back. */
export function release(draft: GameState, holds: (heldBy: string) => boolean): boolean {
  const back = Object.values(draft.cards).filter((c) => c.zone === 'banished' && c.heldBy && !holds(c.heldBy));
  back.forEach((c) => {
    enterField(draft, c, c.owner);
    pushLog(draft, c.owner, `${c.name} returns to the field`);
  });
  return back.length > 0;
}

/** A creature (or anything on the field) goes to its owner's Dustrealm — banished instead, with a Resolve or Adrenaline counter. */
export function die(draft: GameState, card: CardInstance, why: string): boolean {
  if (card.zone !== 'field' && card.zone !== 'leylineRow') return false;
  if (why === 'is sacrificed' && sacrificeInstead(draft, card)) return false;
  pushLog(draft, null, `${card.name} ${why}`);
  if (isCreature(card) && (card.counters.Resolve || card.counters.Adrenaline)) {
    pushLog(draft, null, `${card.name} is banished instead of dying`);
    banish(draft, card);
    return true;
  }
  sendToDustrealm(draft, card);
  return true;
}

export function destroy(draft: GameState, card: CardInstance): boolean {
  if (card.zone !== 'field' && card.zone !== 'leylineRow') return false;
  if (isCreature(card) && draft.turnUse?.[card.owner]?.unbreakable) {
    pushLog(draft, null, `${card.name} can't be destroyed this turn`);
    return false;
  }
  return die(draft, card, 'is destroyed');
}

/** Control of it passes for good. It keeps its counters, its damage, and whatever is attached to it. */
export function takeControl(draft: GameState, card: CardInstance, player: PlayerId) {
  if (card.owner === player || (card.zone !== 'field' && card.zone !== 'leylineRow')) return;
  card.home ??= card.owner;
  card.owner = player;
  card.zoneIndex = nextZoneIndex(draft, player, card.zone);
  if (card.home === player) delete card.home;
  pushLog(draft, player, `${playerName(draft, player)} takes control of ${card.name}`);
}

interface TokenOpts {
  size?: number;
  keywords?: string[];
  gives?: string[];
}

/** Conjures tokens, written as on a card: conjure(…, '1/1 corrupt Skeleton', 2). */
export function conjure(draft: GameState, player: PlayerId, phrase: string, count: number, opts: TokenOpts = {}): CardInstance[] {
  const tmpl = tokenOptionsFor({ rulesText: `Conjure a ${phrase}.` })[0]?.template;
  if (!tmpl || count <= 0) return [];
  const made = Array.from({ length: Math.min(count, 40) }, () =>
    place(draft, player, {
      name: tmpl.name,
      power: opts.size ?? tmpl.power,
      toughness: opts.size ?? tmpl.toughness,
      affinity: tmpl.affinity,
      imageUrl: tmpl.imageUrl,
      // What it's given, it has for good: printed on it, as far as the game is concerned.
      rulesText: [tmpl.rulesText, ...(opts.gives ?? []).map((g) => g.replace(/^./, (l) => l.toUpperCase()))].filter(Boolean).join('\n') || undefined,
    }),
  );
  for (const t of made) {
    const extra = (opts.keywords ?? []).filter((k) => !keywordsOf(draft, t).includes(k));
    if (extra.length) t.keywords = extra;
    t.exhausted = !comesReady(draft, t);
  }
  const [t] = made;
  pushLog(draft, player, `${playerName(draft, player)} conjures ${count === 1 ? 'a' : count} ${t.power ?? 'X'}/${t.toughness ?? 'X'} ${t.name} token${count === 1 ? '' : 's'}`);
  return made;
}

function place(draft: GameState, player: PlayerId, card: Partial<CardInstance> & { name: string }): CardInstance {
  const id = newTokenId();
  draft.cards[id] = {
    type: 'Token',
    zone: 'field',
    owner: player,
    position: { x: 50, y: 50 },
    zoneIndex: nextZoneIndex(draft, player, 'field'),
    exhausted: true,
    faceDown: false,
    revealedTo: [],
    isFlipped: false,
    counters: {},
    arrivedTurn: draft.turn,
    ...card,
    id,
  };
  return draft.cards[id];
}

/** A token that's a copy of this creature, as it's printed. */
export function copyOf(draft: GameState, player: PlayerId, card: CardInstance, change: { size?: [number, number]; types?: string[]; affinity?: string } = {}): CardInstance {
  const t = place(draft, player, {
    name: card.name,
    cost: card.cost,
    power: change.size?.[0] ?? card.power,
    toughness: change.size?.[1] ?? card.toughness,
    affinity: change.affinity ?? card.affinity,
    imageUrl: card.imageUrl,
    rulesText: card.rulesText,
    ...(change.types || card.types ? { types: [...(card.types ?? []), ...(change.types ?? [])] } : {}),
  });
  t.exhausted = !comesReady(draft, t);
  pushLog(draft, player, `${playerName(draft, player)} conjures a copy of ${card.name}`);
  return t;
}
