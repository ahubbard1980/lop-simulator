// Core domain types for the LoP sandbox simulator.
// See GAME_REFERENCE.md for the game rules this models.

import type { Rarity } from '../data/rarity';
import type { Deck } from '../deck/types';
import type { Happening } from './rules/events';
import type { Effect, Filter } from './rules/parts';
import type { Link } from './rules/lasting';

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
  /** Keywords it came into play with, on top of its text ("a 1/1 Spawn with Rush"). */
  keywords?: string[];
  /** Who put each of its Frost counters there, oldest first. */
  frostBy?: PlayerId[];
  /** It has taken damage from a source with Venom: destroyed at the next check. */
  venomed?: boolean;
  /** Creatures that have damaged it this turn. */
  hurtBy?: string[];
  /** The turn it last attacked: once a turn, whoever controls it. */
  attackedTurn?: number;
  /** Banished only while this card is on the field; or until end of turn. */
  heldBy?: string;
  /** Chosen for it as it came into play: a creature type, an affinity, Intelligence or Leadership. */
  chosen?: string;
  /** What it has become while in play: "It is a 2/2 corrupt Thrall in addition to its other types". */
  became?: { size: [number, number]; affinity?: string };
  /** How it came into play. */
  came?: { cast?: boolean; opener?: boolean; paidForIt?: boolean };
  /** Put back into a hand this turn by something that says it can't be played again until the next. */
  lockedTurn?: number;
  /** Cards that marked it while it was in a hand: they're watching for it to be played (Priest of Valthorian). */
  marks?: string[];
  /** The enemy it has cursed. */
  cursed?: PlayerId;
  /** Which of its options have been chosen ("one that hasn't been chosen yet"). */
  used?: number[];
  /** "The first time this would…" replacements it has used up. */
  spent?: string[];
}

/** An "until end of turn" change to a card, gone with the turn. */
export interface TempEffect {
  power?: number;
  toughness?: number;
  keyword?: string;
  /** More than one keyword at once ("Soar", "Protection 1"). */
  keywords?: string[];
  /** Abilities it has been given, as a card would print them. */
  gives?: string[];
  cantBlock?: boolean;
  cantAttack?: boolean;
  /** It doesn't ready at the start of the next turn. */
  staysExhausted?: boolean;
  /** It has lost its abilities — for the turn, or for as long as it has this counter. */
  silenced?: boolean;
  whileCounter?: string;
  /** Lasts through this turn's end and into the next turn. */
  nextTurn?: boolean;
  /** Sacrificed at end of turn. */
  doomed?: boolean;
  /** In words, for the card's badge: "Can't block". */
  note?: string;
  /** It's a 1/1 chaotic Spawn with no abilities (Xalith). */
  spawn?: boolean;
  /** "When this attacks, Learn 1" (Aelorian). */
  learns?: boolean;
  /** Goes back to this player at end of turn. */
  returnTo?: PlayerId;
  /** Lasts as long as this link does, not the turn (rules/lasting.ts). */
  link?: string;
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

/** A creature's attack in the combat under way. */
export interface Attack {
  cardId: string;
  /** With Hunt, the enemy creature it attacks; otherwise it attacks the enemy. */
  prey?: string;
  /** The creatures blocking it, in the order they were declared. */
  blockers: string[];
}

/** Combat under way (engine/rules/combat.ts). */
export interface CombatState {
  id: string;
  /** Whose combat it is. */
  player: PlayerId;
  /** attacked → blocking → blocked → damage → ending */
  step: 'attacked' | 'blocking' | 'blocked' | 'first' | 'second' | 'ending' | 'over';
  attacks: Attack[];
  /** Creatures that have dealt their damage this combat. */
  struck: string[];
  /** It's this player's Action, not one that follows another. */
  alone?: boolean;
  /** How each creature's damage has been divided, by its id, then by what it's dealt to. */
  shares?: Record<string, Record<string, number>>;
}

/** One step of combat damage: who hit what, and how much got through. */
export interface Blow {
  id: string;
  hits: { from: string; to: string; n: number }[];
}

export interface Division {
  cardId: string;
  player: PlayerId;
  /** What it can deal damage to; the enemy's Lord stands for the enemy. */
  among: string[];
  total: number;
  /** What each must be given before the enemy can be given any (Stampede), or before others. */
  lethal: Record<string, number>;
  /** The Lord's card, when Stampede lets the rest through to the enemy. */
  through?: string;
  /** Has to be given lethal damage before the others. */
  first?: string[];
}

/** What a card's ability or spell is waiting for a player to decide. */
export interface Ask {
  kind: 'cards' | 'buttons' | 'divide';
  prompt: string;
  /** Chosen to pay a cost with. */
  cost?: 'sacrifice' | 'reassemble';
  /** Only these. */
  among?: string[];
  min?: number;
  max?: number;
  /** 'buttons' */
  options?: { label: string; value: number; off?: string }[];
  /** It can be turned down. */
  may?: boolean;
  /** 'divide': a creature's combat damage, shared out. */
  division?: Division;
}

/** A card's spell or ability on the stack, carrying what it still has to do (engine/rules/run.ts). */
export interface Doing {
  /** announce: choices being made and its cost paid. waiting: on the stack. resolve: being carried out. */
  phase: 'announce' | 'waiting' | 'resolve';
  kind: 'spell' | 'activated' | 'triggered' | 'window' | 'note';
  /** The source as it was, for when it has left play. */
  source?: CardInstance;
  text: string;
  /** `text` is now the modes chosen. */
  chosenModes?: boolean;
  /** Still to do, and (announcing) already decided. */
  todo: Effect[];
  plan: Effect[];
  ask?: Ask;
  /** Picked before it was asked for, by dropping the card on it. */
  aim?: string;
  /** What's been chosen or affected last (and how those cards were then), and what was conjured. */
  seen?: CardInstance[];
  it: string[];
  /** A trigger's: the cards it's about. */
  about?: string[];
  made: string[];
  roll?: number;
  rolls?: number[];
  tally: Record<string, number>;
  /** Everything chosen as it was used: what it's aimed at. */
  chose: string[];
  did?: boolean;
  opener?: boolean;
  intervened?: boolean;
  paidMore?: boolean;
  paidForIt?: boolean;
  /** What it costs, paid once its choices are made. */
  cost?: { resonance: number; focus: number; exhaust?: boolean; counter?: string; sacrifice?: 'this' | Filter; reassemble?: number; banishThis?: boolean; optional?: number };
  /** Cards chosen to pay it with: sacrificed, or banished for Reassemble. */
  payWith?: string[];
  /** Cast without paying its Resonance cost. */
  free?: boolean;
  /** Where a card came from, to go back to if it's taken back before it's paid for. */
  from?: ZoneName;
  /** …and its place there. */
  fromIndex?: number;
  /** The part of the card it is, for "once each turn". */
  key?: string;
  edict?: boolean;
  /** Used in a response window: no Action. */
  response?: boolean;
  /** What its source was attached to. */
  host?: string;
  /** Where the card goes once it has resolved, if not the Dustrealm. */
  after?: 'banish';
  /** Can't be read: the player does it, then says so. */
  byHand?: boolean;
  /** 'window': players who have let it go by, in a row. */
  passes?: number;
  position?: { x: number; y: number };
  /** Enters with this counter (Consecrate). */
  counter?: string;
  /** A copy of a spell or ability: no card moves when it's done. */
  copy?: boolean;
  /** Two piles of cards, as the enemy split them. */
  piles?: string[][];
  /** A keyword picked. */
  word?: string;
  /** Cards revealed to it from a hand, to hide again. */
  shown?: string[];
  /** Dice already rerolled by its own text. */
  rerolled?: number[];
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
  /** Online: the player who left, once the other has claimed the match for it. It ends there, whatever the score. */
  left?: PlayerId;
  /** Between games: each player's deck for the next game, keyed in once they've submitted it. */
  submitted?: Partial<Record<PlayerId, Deck | null>>;
}

/** The rules an online game is played by: both players' copies of the app must agree on them (engine/cardData.ts). */
export interface OnlineRules {
  /** ENGINE_PROTOCOL. */
  protocol: number;
  /** The fingerprint of the card data the engine reads. */
  cards?: string;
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
  /** An online match (stamped on the room's board): the rules it's played by. Online, a player can act only from their own seat. */
  online?: OnlineRules;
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
  /** The rules engine keeps out of this game: every move is made by hand. (The tutorial used to; nothing sets it now.) */
  scripted?: boolean;
  /** What has just happened, for triggered abilities to see (engine/rules/events.ts). */
  happened?: Happening[];
  /** Effects that last as long as a card stays as it is (engine/rules/lasting.ts). */
  links?: Link[];
  /** Triggers that have gone off, waiting for what's resolving to finish before they go on the stack. */
  waiting?: Pending[];
  combat?: CombatState;
  /** The damage dealt in this turn's last combat, a step at a time, for the board to show (CombatFx.tsx). */
  blows?: Blow[];
  /** The last few spells and abilities to resolve, for the screen. */
  resolved?: Resolved[];
  /** The player holding the Action has taken it: they can attack, or hand over. */
  acted?: boolean;
  /** The turn is ending: its triggers resolve, then the next turn begins. Who pressed it, and the action's id. */
  ending?: { by: PlayerId; id: string };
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
/** What an item on the stack is, to the screen. */
export type StackKind = 'spell' | 'copy' | 'trigger' | 'ability' | 'edict' | 'ultimate' | 'ascend' | 'learn';

/** A spell or ability that has just resolved, kept briefly for the screen to show (engine/rules/shown.ts). */
export interface Resolved {
  id: string;
  player: PlayerId;
  /** The card it came from. */
  source: string;
  kind: StackKind;
  name: string;
  text: string;
  /** What it chose or affected. */
  targets: string[];
}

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
  /** It's a card's, not a Lord's: what it does and how far it has got. */
  doing?: Doing;
  /** The other player is playing a response to it. */
  responding?: boolean;
  /** Set off by clicking it in the start-of-turn tray (TurnTriggers.tsx). While it only asks its
   * owner something, the tray card was its showing: the stack doesn't show it a second time. */
  fromTray?: boolean;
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
  /** The Actions they've taken this turn, in order. */
  actions?: ('cast' | 'ability' | 'edict' | 'ultimate' | 'combat')[];
  /** They've declared combat. */
  fought?: boolean;
  /** Edicts and Ultimates used, their Champions' too. */
  edicts?: number;
  /** They can't use any this turn. */
  noEdicts?: boolean;
  /** They've gained Focus. */
  gainedFocus?: boolean;
  /** Extra Actions still to come: after their next one, they act again. */
  extraActions?: number;
  /** They can't gain Focus this turn. */
  noFocus?: boolean;
  /** Enemy spells and abilities can't choose them this turn. */
  veiled?: boolean;
  /** Creatures that entered under their control. */
  arrivals?: number;
  /** Intelligence and Leadership gained for the turn. */
  intelligence?: number;
  leadership?: number;
  /** Their Lord's printed Intelligence and Leadership have changed places. */
  swapped?: boolean;
  /** The next Chant they cast can be an Interrupt for no extra cost. */
  nextChantQuick?: boolean;
  /** Who acted first this turn is this player. */
  wentFirst?: boolean;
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
  /** Their last Edict, as it went on the stack: what a copy is made from. */
  lastEdict?: Pending;
  /** Only these of their creatures can block this turn. */
  onlyBlock?: string[];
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
