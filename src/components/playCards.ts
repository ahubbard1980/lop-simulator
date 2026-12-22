import type { ActionInput } from '../engine/actions';
import { isAttachment } from '../engine/keywords';
import { abilityMenu, castProblem, castWays, timingOf } from '../engine/rules/cast';
import { blockingPlayer, canDeclare, preyFor, whyNoAttack, whyNoBlock } from '../engine/rules/combat';
import type { CardInstance, GameState, PlayerId } from '../engine/types';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { playCue } from '../audio/cardCues';
import { playSfx, SFX } from '../audio/sfx';
import { parseCardTargetId, parseZoneDropId } from './dnd';

// Playing cards with the rules engine (engine/rules): what a drop or a click
// on a card means, and which cards can be used right now.
//
// Nothing is ever locked: whatever the rules refuse can still be done by hand
// from the note that says why, or from the right-click menu.

type Dispatch = (action: ActionInput) => void;

/** Does whoever sits at this screen play this seat? (Both, when there's no one else.) */
export const playsFor = (viewer: PlayerId, player: PlayerId): boolean => viewer === player || (useMultiplayerStore.getState().mySeat === null && !useUIStore.getState().soloSeat && useGameStore.getState().state?.mode !== 'goldfish');

const IN_PLAY = new Set<string>(['field', 'leylineRow', 'nexusLord', 'chants']);

// ---------- What can be used ----------

export interface Usable {
  /** Cards that can be cast now. */
  cast: ReadonlySet<string>;
  /** Cards in play with an ability that can be used now (Channeling aside). */
  ability: ReadonlySet<string>;
  /** Creatures that could attack now. */
  attack: ReadonlySet<string>;
}
const NONE: Usable = { cast: new Set(), ability: new Set(), attack: new Set() };
const worked = new WeakMap<GameState, Partial<Record<PlayerId, Usable>>>();

/** Everything this player could do right now. Worked out once for each state. */
export function usableNow(state: GameState | null | undefined, player: PlayerId): Usable {
  if (!state || state.scripted) return NONE;
  if (typeof timingOf(state, player) === 'object' && !canDeclare(state, player)) return NONE;
  let each = worked.get(state);
  if (!each) worked.set(state, (each = {}));
  const known = each[player];
  if (known) return known;
  const cast = new Set<string>();
  const ability = new Set<string>();
  const attack = new Set<string>();
  const attacking = canDeclare(state, player);
  Object.values(state.cards).forEach((c) => {
    if (c.owner !== player) return;
    if (c.zone === 'hand' || c.zone === 'dustrealm') {
      if (castWays(state, player, c).some((w) => !w.why)) cast.add(c.id);
    }
    if (c.zone === 'field' || c.zone === 'leylineRow') {
      if (abilityMenu(state, player, c).some((a) => !a.why && !a.immediate)) ability.add(c.id);
    }
    if (attacking && c.zone === 'field' && !whyNoAttack(state, c)) attack.add(c.id);
  });
  return (each[player] = { cast, ability, attack });
}

/** A set of ids as one string, to compare cheaply, and to look in. */
export const listed = (ids: ReadonlySet<string>): string => (ids.size ? `,${[...ids].join()},` : '');
export const inList = (list: string, id: string): boolean => list.includes(`,${id},`);

// ---------- Attacking and blocking ----------

/** Begin choosing attackers, with these already in. */
export function startAttack(state: GameState, player: PlayerId, ...first: string[]) {
  if (!canDeclare(state, player)) return;
  playSfx(SFX.attackReady);
  // Nothing attacks until it's picked: only a creature the player started
  // from (its Attack, or dragged at the enemy) is in from the start.
  const into = first;
  const now = into.find((id) => preyFor(state, state.cards[id]).length > 0);
  // Picked as it begins: its own sound, once the Attack sound has struck.
  if (into[0]) window.setTimeout(() => playCue(state.cards[into[0]].name), 450);
  useUIStore.getState().setCombatPlan({ kind: 'attack', picks: Object.fromEntries(into.map((id) => [id, null])), ...(now ? { now } : {}) });
}

// ---------- A card dropped ----------

/**
 * A single card let go over something. True when the rules took it from
 * there: it's being cast, joining an attack or a block, or was refused with
 * the reason. False leaves the card to be moved by hand.
 */
export function dropCard(state: GameState, viewer: PlayerId, cardId: string, overId: string, dispatch: Dispatch, byHand: () => void): boolean {
  const card = state.cards[cardId];
  if (!card || state.scripted || !playsFor(viewer, card.owner)) return false;
  const target = state.cards[parseCardTargetId(overId) ?? ''];
  const zone = target ? target.zone : parseZoneDropId(overId)?.zone;
  if (!zone || target?.id === cardId) return false;

  // A creature dragged at the enemy attacks; onto an attacker, it blocks.
  if (card.zone === 'field') {
    const theirs = target ? target.owner !== card.owner : parseZoneDropId(overId)?.player !== card.owner;
    const ui = useUIStore.getState();
    if (target && blockingPlayer(state) === card.owner && !whyNoBlock(state, card, target)) {
      ui.setCombatPlan({ kind: 'block', picks: { ...(ui.combatPlan?.kind === 'block' ? ui.combatPlan.picks : {}), [cardId]: target.id } });
      return true;
    }
    if (theirs && (zone === 'field' || zone === 'nexusLord' || zone === 'leylineRow' || zone === 'hand') && !card.attachedTo && canDeclare(state, card.owner) && !whyNoAttack(state, card)) {
      const prey = target && preyFor(state, card).some((p) => p.id === target.id) ? target.id : null;
      ui.setCombatPlan({ kind: 'attack', picks: { ...(ui.combatPlan?.kind === 'attack' ? ui.combatPlan.picks : {}), [cardId]: prey } });
      return true;
    }
    return false;
  }

  if ((card.zone !== 'hand' && card.zone !== 'dustrealm') || !IN_PLAY.has(zone) || card.type === 'Leyline' || card.type === 'Token' || card.type === 'NexusLord') return false;
  const { way, why } = castProblem(state, card.owner, card);
  if (way) {
    // An attachment goes on what it's dropped on. A Chant is let go anywhere on
    // the board, so only one dropped on an enemy card is taken as aimed at it.
    const aimed = target && (isAttachment(card) || (card.type === 'Chant' && target.owner !== card.owner));
    dispatch({ type: 'CAST', player: card.owner, cardId, way: way.key, ...(aimed ? { toCardId: target.id } : {}) });
    return true;
  }
  // Nothing on it can be cast from a Dustrealm: it's being moved.
  if (!castWays(state, card.owner, card).length) return false;
  useUIStore.getState().notify(`${card.name}: ${why}.`, { label: 'Put it there anyway', run: byHand });
  return true;
}

// ---------- A card clicked ----------

/**
 * A card in play was clicked: choosing it for an attack, or opening what it
 * can do. False when there's nothing of the kind, and the click turns it.
 */
export function clickCard(state: GameState, viewer: PlayerId, card: CardInstance): boolean {
  if (state.scripted) return false;
  // The other player's cards are theirs to turn (the right-click menu still can).
  if (!playsFor(viewer, card.owner)) return state.mode !== 'goldfish';
  if (state.concentrate) return false;
  const usable = usableNow(state, card.owner);
  const entries = abilityMenu(state, card.owner, card).filter((a) => !a.immediate);
  if (usable.attack.has(card.id) && !usable.ability.has(card.id)) {
    startAttack(state, card.owner, card.id);
    return true;
  }
  if (!entries.length) return false;
  // The card's preview would cover the menu.
  useUIStore.getState().setHoveredCard(null);
  useUIStore.getState().openCardMenu(card.id);
  return true;
}
