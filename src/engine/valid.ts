import type { Action } from './actions';
import type { ZoneName } from './types';

// Is this a move at all? Online, moves come from the other player's browser by
// way of the server, which checks whose they are but not what's in them. One
// with a piece missing, or of the wrong kind, would trip the rules — for both
// players, and again on every refresh, as the game is replayed from its moves.
// So each is checked against its shape first, and one that doesn't fit is
// skipped (reducer.ts reduceLog): by both clients alike, so they stay in step.
//
// This is only about shape. Whether a move is allowed is the rules' business.

type Check = (v: unknown) => boolean;

const seat: Check = (v) => v === 'p1' || v === 'p2';
/** Up to `max` characters. */
const text =
  (max: number): Check =>
  (v) =>
    typeof v === 'string' && v.length <= max;
/** The id of something, or a name used as a key: never one every object already has ("constructor"). */
const key: Check = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200 && !(v in Object.prototype);
const num: Check = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e6;
const flag: Check = (v) => typeof v === 'boolean';
const oneOf =
  (...of: string[]): Check =>
  (v) =>
    typeof v === 'string' && of.includes(v);
const list =
  (each: Check, max = 500): Check =>
  (v) =>
    Array.isArray(v) && v.length <= max && v.every(each);
const object =
  (needs: Record<string, Check>, may: Record<string, Check> = {}): Check =>
  (v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
    const o = v as Record<string, unknown>;
    return (
      Object.entries(needs).every(([k, check]) => check(o[k])) &&
      // Left out, or null, is fine for what a move may do without.
      Object.entries(may).every(([k, check]) => o[k] === undefined || o[k] === null || check(o[k]))
    );
  };

const ZONES: Record<ZoneName, true> = {
  deck: true,
  hand: true,
  field: true,
  leylineRow: true,
  dustrealm: true,
  banished: true,
  nexusLord: true,
  chants: true,
};
const zone = oneOf(...Object.keys(ZONES));
const spot = object({ x: num, y: num });
const playerCounter = oneOf('health', 'focus', 'resonance');
const picks = list(list(key));

/** What each kind of move must have, and what it may. Every kind has to be here (the type says so). */
const SHAPES: Record<Action['type'], [needs: Record<string, Check>, may?: Record<string, Check>]> = {
  MOVE_CARD: [{ cardId: key, toZone: zone, toOwner: seat }, { position: spot, toIndex: num }],
  TAP_CARD: [{ cardId: key, exhausted: flag }],
  FLIP_CARD: [{ cardId: key }, { faceDown: flag, isFlipped: flag }],
  ADJUST_PLAYER_COUNTER: [{ targetPlayer: seat, counter: playerCounter, delta: num }],
  SET_PLAYER_COUNTER: [{ targetPlayer: seat, counter: playerCounter, value: num }],
  ADJUST_CARD_COUNTER: [{ cardId: key, counter: key, delta: num }],
  SET_CARD_COUNTER: [{ cardId: key, counter: key, value: num }],
  REVEAL_CARD: [{ cardId: key, toPlayer: seat }],
  ATTACH_CARD: [{ cardId: key, toCardId: key }],
  DETACH_CARD: [{ cardId: key }],
  DRAW: [{ targetPlayer: seat, count: num }],
  SHUFFLE_DECK: [{ targetPlayer: seat }, { keepTop: list(key), keepBottom: list(key) }],
  MILL: [{ targetPlayer: seat, count: num }],
  CREATE_TOKEN: [
    { targetPlayer: seat, name: text(200), cardType: text(40), zone },
    { power: num, toughness: num, position: spot, affinity: text(40), imageUrl: text(2000), rulesText: text(4000), ready: flag },
  ],
  SET_TURN: [{ turn: num }],
  PASS_ACTION: [{}, { from: seat }],
  STILL_ACTING: [{}, { turn: num }],
  CHAT: [{ text: text(2000) }],
  CONCENTRATE_BACK: [{}, { phase: key }],
  RESOLVE_TRIGGER: [{ cardId: key }, { turn: num }],
  CAST: [{ cardId: key }, { toCardId: key, position: spot, way: oneOf('hand', 'intervene', 'reassemble', 'consecrate') }],
  ACTIVATE: [{ cardId: key, key }, { toCardId: key }],
  DECLARE_ATTACKERS: [{ attacks: list(object({ cardId: key }, { prey: key })) }],
  DECLARE_BLOCKERS: [{ blocks: list(object({ cardId: key, attacker: key })) }],
  LORD_ABILITY: [{ cardId: key, ability: key }, { picks }],
  ANSWER_ABILITY: [{ item: key, answer: oneOf('ok', 'respond', 'countered') }, { letAll: flag }],
  TAKE_BACK: [{ item: key }],
  CHOOSE: [{ item: key }, { picks, option: num }],
  LEARN: [{ count: num }],
  SIPHON: [{ count: num }],
  SETUP_GAME: [{ mode: oneOf('goldfish', 'hotseat') }],
  READY_ALL: [{}],
  NEW_TURN: [{}, { fromTurn: num }],
  DECLINE_LEYLINE: [{}, { turn: num }],
  MOVE_TO_DECK: [{ cardId: key, position: oneOf('top', 'bottom', 'shuffle') }],
  PEEK: [{ targetPlayer: seat, count: num }],
  ROLL_DICE: [{ sides: num }],
  CREATE_ARROW: [{ fromCardId: key, toCardId: key }],
  REMOVE_ARROW: [{ arrowId: key }],
  MULLIGAN: [{ cardIds: list(key) }],
  KEEP_HAND: [{}],
  REVEAL_HAND: [{}],
  END_REVEAL: [{}, { revealId: key, discardCardId: key }],
  CONCEAL_HAND: [{}],
  CHOOSE_INITIATIVE: [{ first: seat }],
  CONCEDE: [{}],
  CLAIM_WIN: [{}],
  SUBMIT_DECK: [{ deck: object({ entries: list(object({ key: text(300), count: num }), 1000) }) }],
};

const base = object({ id: key, player: seat });

export function validAction(action: unknown): action is Action {
  if (!base(action)) return false;
  const type = (action as { type?: unknown }).type;
  if (typeof type !== 'string' || !Object.hasOwn(SHAPES, type)) return false;
  const [needs, may] = SHAPES[type as Action['type']];
  return object(needs, may)(action);
}
