// Core domain types for the LoP sandbox simulator.
// See GAME_REFERENCE.md for the game rules this models.

import type { Rarity } from '../data/rarity';
import type { Deck } from '../deck/types';

export type PlayerId = 'p1' | 'p2';

export type ZoneName =
  | 'deck'
  | 'hand'
  | 'field'
  | 'leylineRow'
  | 'dustrealm'
  | 'banished'
  | 'nexusLord'
  /** Shared LIFO stack for Rituals/Interrupts — not owned by either player, sits between the two halves. */
  | 'chants';

export type CardType =
  | 'Creature'
  | 'Champion'
  | 'Ancient'
  | 'Chant'
  | 'Enchantment'
  /** Legendary, standalone field enchantment (singleton rule) — unlike a plain Enchantment, it's never an attachable aura. */
  | 'Ancient Enchantment'
  | 'Relic'
  /** Legendary, standalone Relic (singleton rule) — like Ancient Enchantment but for Relics; some print with a fixed affinity and a "shares an affinity with you" play restriction. */
  | 'Ancient Relic'
  | 'Leyline'
  | 'NexusLord'
  | 'Token';

export interface CardInstance {
  id: string;
  name: string;
  type: CardType;
  affinity?: string;
  cost?: number;
  /** Attack. */
  power?: number;
  /** Defense. */
  toughness?: number;
  rulesText?: string;
  flavorText?: string;
  rarity?: Rarity;
  /** Card set this card belongs to, e.g. 'Awakening'. */
  set?: string;
  imageUrl?: string;
  backImageUrl?: string;
  backRulesText?: string;
  /** From CardTemplate — whether this permanent enters play ready (true) or
   * exhausted (false). Undefined defaults to ready, same as before this
   * field existed. Only meaningful for Leylines/creatures on entry. */
  entersReady?: boolean;

  owner: PlayerId;
  zone: ZoneName;
  /** Free-position within the field/leyline row, in percent of zone bounds. */
  position: { x: number; y: number };
  /** Stacking/order index within a zone (hand fan order, deck order, etc). */
  zoneIndex: number;

  exhausted: boolean;
  faceDown: boolean;
  /** Player ids this face-down/hidden card is revealed to, beyond its owner. */
  revealedTo: PlayerId[];
  /** Card id of the permanent this card (a Sigil) is attached to. */
  attachedTo?: string;
  /** For Nexus Lords / dual-face cards. */
  isFlipped: boolean;
  /** Set true only when a Leyline enters the row already exhausted
   * (`entersReady: false` on its template) — it can't be auto-tapped or
   * counted toward a spell's cost that turn, since it hasn't legitimately
   * produced any Resonance yet. Cleared the moment it becomes ready again
   * (manually, via Ready All, or at New Turn), same as real cost-payment
   * eligibility. Runtime-only; never comes from CardTemplate. */
  resonanceLocked?: boolean;

  counters: Record<string, number>;
  /** The turn it came into play (or changed sides), while it's on the field:
   * a creature without Rush is Bound that turn (engine/options.ts). */
  arrivedTurn?: number;
  /** Damage marked on it this turn by an ability the game resolved (effects.ts). */
  damage?: number;
  /** What's been done to it "until end of turn". */
  temp?: TempEffect[];
  /** Creature types it has been given on top of its printed ones ("It's a Plant in addition to its other types"). */
  types?: string[];
  /** Whose card it is, while another player controls it: where it goes when it leaves play. */
  home?: PlayerId;
}

/** An "until end of turn" change to a card, gone with the turn. */
export interface TempEffect {
  power?: number;
  toughness?: number;
  keyword?: 'Steadfast' | 'Rush';
  /** In words, for the card's badge: "Can't block". */
  note?: string;
  /** It's a 1/1 chaotic Spawn with no abilities (Xalith). */
  spawn?: boolean;
  /** "When this attacks, Learn 1" (Aelorian). */
  learns?: boolean;
  /** Goes back to this player at end of turn. */
  returnTo?: PlayerId;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  health: number;
  focus: number;
  resonance: number;
  /** The opening-hand mulligan (see MulliganWindow.tsx): 'pending' while the
   * player is still deciding which cards to keep, 'done' once they've kept
   * or mulliganed. Absent for a player who has none to make (Goldfish's
   * cardless opponent) and in states from before mulligans existed. */
  mulligan?: 'pending' | 'done';
}

export interface LogEntry {
  id: string;
  timestamp: number;
  player: PlayerId | null;
  message: string;
  kind: 'action' | 'chat';
}

/** A visual "I'm targeting/blocking that" pointer drawn from one card to
 * another (or a Nexus Lord, itself just a CardInstance) — purely advisory,
 * like `initiative`/`actionHolder`. Persists in shared state (so both
 * players see it, and it survives replay/undo) until either player clicks
 * it away or NEW_TURN clears the board of them. */
export interface ArrowInstance {
  id: string;
  fromCardId: string;
  toCardId: string;
  /** Who drew it — either player can still remove it; this is just for the log. */
  player: PlayerId;
}

/** A hand revealed to the other player (Reveal hand) — while this is set,
 * that player gets the revealed-hand window and may pick one of the cards
 * for its owner to discard (see RevealedHandWindow.tsx). */
export interface HandReveal {
  /** The REVEAL_HAND action's id — an END_REVEAL names the reveal it closes. */
  id: string;
  from: PlayerId;
  to: PlayerId;
  /** Only the cards still revealed (reduce() drops any that leave the hand). */
  cardIds: string[];
}

/**
 * The best-of-three this game belongs to (see engine/match.ts). Each game is
 * its own GameState — online, its own game epoch — and carries the match so
 * far forward into the next one.
 */
export interface MatchState {
  /** Which game of the match this is: 1, 2 or 3. */
  game: number;
  /** The winner of each finished game, in order — this game's is added when it ends. */
  winners: PlayerId[];
  /** Who decides who takes the Initiative this game: the roll's winner in game 1, the previous game's loser after that. */
  chooser: PlayerId;
  /** Game 1's opening roll: one [p1, p2] pair of d6s per round (a tie rolls again). */
  roll?: [number, number][];
  /** Who took the Initiative for turn 1, once the chooser has decided. */
  first?: PlayerId;
  /** Each player's deck as this game was built from it — where sideboarding starts. Null when there's no deck to board (Goldfish's empty seat, a random pool). */
  decks: Record<PlayerId, Deck | null>;
  /** The player who conceded this game, once one has. */
  conceded?: PlayerId;
  /** Between games: each player's deck for the next game, keyed in once they've submitted it. */
  submitted?: Partial<Record<PlayerId, Deck | null>>;
}

export interface GameState {
  players: Record<PlayerId, PlayerState>;
  cards: Record<string, CardInstance>;
  turn: number;
  initiative: PlayerId;
  /** Manual, player-driven turn-structure flag — who currently "has the
   * action". The engine has no concept of Actions/Interrupts and doesn't
   * gate this in any way; either player can pass it at any time via the
   * Pass Action button. Purely advisory bookkeeping, like `initiative`. */
  actionHolder: PlayerId;
  arrows: Record<string, ArrowInstance>;
  log: LogEntry[];
  /** Absent when no hand is being shown (and in states from before reveals existed). */
  handReveal?: HandReveal;
  mode: 'goldfish' | 'hotseat';
  rngState: number;
  /** The best-of-three this game is part of; absent in states from before matches existed. */
  match?: MatchState;
  /** Whether anything that isn't quiet (concentrate.ts quietAction) has happened since the last pass. */
  actedSincePass?: boolean;
  /** The player whose pass was empty (nothing done since the pass before),
   * as long as nothing has been done since: the other player passing without
   * acting too begins Concentrate (engine/concentrate.ts). Cleared by any
   * action, and by a pass that isn't empty. */
  passedOut?: PlayerId;
  /** Players shown as having no actions left this turn (engine/options.ts):
   * the Action isn't passed to them, and the other player's next pass begins
   * Concentrate. One who gets an option back leaves the list. */
  noActions?: PlayerId[];
  /** What each player has used up this turn, as far as the board shows it. */
  turnUse?: Partial<Record<PlayerId, TurnUse>>;
  /** The tutorial: every pass is scripted, so none is skipped. */
  scripted?: boolean;
  /** Present during the Leyline step after the start-of-turn draw: each
   * player plays a Leyline or declines, then the triggers line up. */
  leylineStep?: LeylineStepState;
  /** The Leyline each player has played from their hand this turn (its card
   * id). Only a guide: a player without one is shown they can still play
   * theirs in the Concentrate phase (leylineStep.ts canPlayLeyline). */
  leylinePlayed?: Partial<Record<PlayerId, string>>;
  /** Present while the board is in the Concentrate phase. */
  concentrate?: ConcentrateState;
  /** Nexus Lord abilities and triggers waiting on a player, the one resolving
   * now first (engine/pending.ts). Absent when none. */
  pending?: Pending[];
  /** What each player's Lord has done this game. */
  lords?: Partial<Record<PlayerId, LordRecord>>;
  /** This turn's start-of-turn triggers still to resolve, in order — the
   * Initiative player's first (engine/turnTriggers.ts). Absent when none. */
  turnTriggers?: TurnTrigger[];
}

/** An ability or trigger waiting on a player (engine/pending.ts). */
export interface Pending {
  id: string;
  /** Who controls it. */
  player: PlayerId;
  /** Where it comes from: their Nexus Lord. */
  cardId: string;
  /** Its id in the Lord's abilities (lordAbilities.ts). */
  ability: string;
  /** 'answer': the other player lets it happen, or responds. 'choose': `who` has a choice to make. */
  stage: 'answer' | 'choose';
  who: PlayerId;
  /** Partway through: which of the ability's steps this is. */
  step?: string;
  /** What's been chosen so far, choice by choice. */
  picks?: string[][];
  /** A number it carries along: a die, an amount. */
  n?: number;
  /** Cards it carries along. */
  cardIds?: string[];
  /** The step to go on to after this one (a Learn in the middle of an ability). */
  then?: string;
  /** The other player is playing a response to it. */
  responding?: boolean;
  /** What was paid, to give back if it's taken back before it's answered. */
  paid?: { focus?: number; tapped?: string[]; channeled?: number; counters?: { cardId: string; name: string; n: number }[]; final?: boolean };
}

export interface LordRecord {
  /** The turn it last Ascended: its Ultimate waits for a later one. */
  ascendedTurn?: number;
  /** The turn its Ultimate was used — once a game. */
  ultimate?: number;
}

export interface TurnUse {
  /** Their Lord's Edict or Ultimate was used from its menu. */
  lordActed?: boolean;
  /** Lets the other player's abilities resolve without being asked, for the turn. */
  letAll?: boolean;
  /** "The first time each turn…" abilities that have happened. */
  once?: string[];
  /** Cards drawn, times Learned, Focus Siphoned, and damage their own sources dealt the enemy. */
  drawn?: number;
  learned?: number;
  siphoned?: number;
  dealt?: number;
  /** Dice rolled, and their final results. */
  rolled?: number;
  lastRoll?: number;
  finals?: number[];
  /** Cards discarded to their Lord's Edict. */
  edictDiscards?: string[];
  /** A non-token creature of theirs entered the field. */
  summoned?: boolean;
  /** The next divine spell costs this much less (Maerion). */
  divineLess?: number;
  /** Their creatures can't be destroyed (Curasais). */
  unbreakable?: boolean;
  /** Ursari enter ready with Rush (Ragnar). */
  ursariRush?: boolean;
  /** Resonance Channeled (cards exhausted for it) and not yet spent on a card. */
  channeled?: number;
  /** Focus spent while holding the Action: on an Edict, an Ultimate or a Champion. */
  focus?: number;
  /** How much of that went in the clicks just made, which clicking back up corrects. */
  focusRun?: number;
  /** Life gained. */
  healed?: number;
  /** The creatures they've attacked with: their one combat of the turn is used. */
  attacked?: string[];
  /** The last pass left them out, having nothing to do with the Action. */
  skipped?: boolean;
  /** They've said they can still act, whatever the board looks like. */
  stillActing?: boolean;
}

export interface TurnTrigger {
  cardId: string;
  player: PlayerId;
}

/** The Leyline step at the start of a turn (engine/leylineStep.ts). */
export interface LeylineStepState {
  /** Players who have played their Leyline, declined, or had none to play. */
  done: PlayerId[];
}

/** The Concentrate phase in progress — what Back Up needs to undo it. */
export interface ConcentrateState {
  /** The pass that began this phase (its action id), so Back Up is aimed at this phase and no later one. */
  id?: string;
  /** Who passed last, into the phase: Back Up gives them the Action again. */
  resume: PlayerId;
  /** Leylines exhausted to Concentrate this phase, each having given its owner 1 Focus. */
  tapped: string[];
  /** Players who have pressed New Turn: the turn ends once both have. */
  ready?: PlayerId[];
}
