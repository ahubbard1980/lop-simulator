// The parts every ability is made of. A card is read into these (read.ts),
// and run.ts carries them out. They're plain data: an ability that is partway
// through resolving, waiting for a choice, is kept in the game state as the
// list of what it still has to do.
//
// Nothing here, and nothing that runs them, knows any card by name.

export type Stat = 'intelligence' | 'leadership';

/** A number on a card: printed, or worked out. */
export type Num =
  | number
  | { of: 'stat'; stat: Stat; times?: number; half?: 'up' | 'down'; plus?: number; enemy?: boolean }
  /** The die just rolled (or chosen). */
  | { of: 'roll' }
  /** Counted or remembered as this ability resolved: cards drawn, creatures banished… */
  | { of: 'tally'; name: Tally }
  | { of: 'focusSpent' }
  /** Actions the enemy has taken this turn. */
  | { of: 'enemyActions' }
  /** Creatures that entered under your control this turn. */
  | { of: 'arrivals' }
  | { of: 'countersOnIt'; name: string }
  /** How many of the dice just rolled came up in this range: "for each roll of 4-6". */
  | { of: 'rolls'; from: number; to: number };

export type Tally = 'drawn' | 'sacrificed' | 'sacrificedAttack' | 'banished' | 'moved' | 'dice';

/** What something can be: "an exhausted enemy creature with cost 3 or less". */
export interface Filter {
  /** you (your Lord),  creature, enchantment, relic, leyline, permanent, chant, spell, armament, card, enemy (the player), edict */
  kinds: string[];
  side?: 'yours' | 'enemy';
  zone?: 'dustrealm' | 'stack' | 'hand' | 'deck';
  /** "soldiers", "elementals, spawns and beasts" */
  types?: string;
  /** Not the card it's on. */
  others?: boolean;
  affinity?: string;
  notAffinity?: string;
  exhausted?: boolean;
  fighting?: ('attacking' | 'blocking')[];
  non?: ('token' | 'champion' | 'leyline')[];
  token?: boolean;
  cost?: { max: Num; under?: boolean };
  /** The most all of them together can cost. */
  totalCost?: Num;
  attack?: { max: Num; under?: boolean };
  counter?: string;
  /** Not what was chosen before it. */
  except?: 'it';
}

/** What an effect happens to. */
export type Who =
  /** The card the ability is on. */
  | 'this'
  /** What was chosen, or what the trigger was about. */
  | 'it'
  /** What it's attached to. */
  | 'host'
  | 'you'
  | 'enemy'
  /** What this ability just conjured. */
  | 'made'
  | { every: Filter };

/** Something that has to be true. */
export type Cond =
  | { is: 'stat'; stat: Stat; atLeast: number }
  | { is: 'statOverEnemy'; stat: Stat }
  | { is: 'life'; atLeast: number }
  | { is: 'focusSpent'; atLeast: number }
  | { is: 'focus'; atLeast?: number; under?: number }
  | { is: 'noFocus' }
  | { is: 'healed'; atLeast: number }
  | { is: 'learned' }
  | { is: 'siphoned' }
  | { is: 'summoned' }
  | { is: 'rolled'; atLeast?: number }
  | { is: 'noEdicts' }
  /** The enemy has gained Focus this turn. */
  | { is: 'enemyGainedFocus' }
  | { is: 'initiative'; enemy?: boolean }
  | { is: 'enemyAttacked' }
  /** The enemy declared combat before you did this turn. */
  | { is: 'enemyAttackedFirst' }
  /** The enemy's first Action of the turn was combat. */
  | { is: 'enemyOpenedWithCombat' }
  /** The enemy took the turn's first Action. */
  | { is: 'enemyWentFirst' }
  | { is: 'control'; what: Filter; atLeast: number }
  | { is: 'itIs'; what: Filter }
  | { is: 'youControlHost' }
  | { is: 'itHasCounter'; name: string }
  | { is: 'thisHasCounters'; name: string; atLeast: number }
  | { is: 'thisExhausted'; not?: boolean }
  | { is: 'thisAttacked' }
  | { is: 'ascended' }
  /** This was your first Action of the turn. */
  | { is: 'opener' }
  | { is: 'intervened' }
  | { is: 'paidMore' }
  | { is: 'paidForIt' }
  /** The thing just before this in the text happened. */
  | { is: 'did' }
  /** Something lasts only as long as this card stays as it is (lasting.ts). */
  | { is: 'linked' }
  /** Every one of this card's options has been chosen (a choice "that hasn't been chosen yet"). */
  | { is: 'allUsed'; of: number }
  | { is: 'not'; what: Cond };

export type CounterName = string;

export interface Mode {
  text: string;
  does: Effect[];
}

export interface DieFace {
  from: number;
  to: number;
  text: string;
  does: Effect[];
}

/** One thing an ability does. */
export type Effect =
  // Deciding
  | { do: 'choose'; what: Filter; n: Num; upTo?: boolean; by?: 'enemy'; may?: boolean; /** Chosen as it resolves, not as it's used. */ late?: boolean; /** Keep what was chosen before as well. */ /** Only from what the ability is already about. */ of?: 'it'; /** Shares out this many among them: damage, or counters. */ share?: number; unit?: string }
  /** Already chosen: checked again as it resolves. */
  | { do: 'chosen'; what: Filter; ids: string[]; also?: boolean }
  | { do: 'modes'; modes: Mode[]; n: Num; /** May choose all of them while this is true. */ all?: Cond; allMust?: boolean; again?: boolean; /** Only one not chosen before, as this card remembers. */ fresh?: boolean; /** Chosen, and carried out, by the enemy. */ by?: 'enemy' }
  | { do: 'may'; text: string; does: Effect[]; focus?: number; resonance?: number; life?: number; /** "If you don't, …" */ otherwise?: Effect[] }
  | { do: 'if'; if: Cond[]; then: Effect[]; else?: Effect[] }
  | { do: 'times'; n: Num; does: Effect[] }
  // Dice
  | { do: 'roll'; dice: Num; pick?: boolean; plus?: { if: Cond; n: number }; table?: DieFace[]; final?: boolean; /** The card's own reroll: any of the dice, or one reroll and a choice of results. */ reroll?: { kind: 'any' | 'pick'; if?: Cond }; /** "Other effects cannot modify or reroll this result." */ locked?: boolean }
  // Players
  /** What the die already rolled comes to. */
  | { do: 'byRoll'; table: DieFace[] }
  | { do: 'draw'; n: Num; who?: 'controller' }
  | { do: 'discard'; n: Num; who: 'you' | 'enemy'; random?: boolean }
  | { do: 'mill'; n: Num }
  | { do: 'learn'; n: Num }
  | { do: 'focus'; n: Num }
  | { do: 'loseFocus'; n: Num; /** Life lost instead by a player with no Focus. */ orLife?: number }
  | { do: 'siphon'; n: Num }
  | { do: 'life'; n: Num }
  | { do: 'loseLife'; n: Num; who: 'you' | 'enemy' | 'controller' }
  | { do: 'channel'; n: Num }
  | { do: 'stat'; stat: Stat; n: number }
  | { do: 'swapStats' }
  | { do: 'noEdicts' }
  | { do: 'noFocus'; who: 'enemy' | 'controller' }
  | { do: 'veilYou' }
  // Creatures and permanents
  | { do: 'damage'; n: Num; to: Who; /** Shared out among what was chosen. */ divided?: boolean; /** At the same time. */ also?: Who; /** Takes the place of damage to the same thing. */ same?: boolean }
  | { do: 'damageYou'; n: Num }
  | { do: 'counter'; name: CounterName; n: Num; on: Who; divided?: boolean }
  | { do: 'uncounter'; name: CounterName; n: Num; from: Who }
  | { do: 'moveCounter'; name: CounterName }
  | { do: 'conjure'; token: string; n: Num; size?: Num; ready?: boolean; with?: string[]; gives?: string[]; blocking?: boolean }
  | { do: 'copyToken'; types?: string[]; size?: [number, number]; affinity?: string }
  | { do: 'readyMade'; rush?: boolean }
  | { do: 'become'; size: [number, number]; types: string[]; affinity?: string }
  | { do: 'destroy' | 'sacrifice' | 'exhaust' | 'ready'; what: Who }
  | { do: 'banish'; what: Who; /** Comes back when this leaves the field, or at end of turn. */ until?: 'thisLeaves' | 'endOfTurnIfYours' }
  | { do: 'control'; what: Who; /** For as long as this stays exhausted (lasting.ts). */ while?: 'thisExhausted' }
  /** "When this becomes ready or leaves the field, destroy that creature": what was chosen lasts only while this stays exhausted. */
  | { do: 'tie'; what: Who; end: 'destroy' }
  | { do: 'sacrificeLater'; what: Who }
  | { do: 'toHand'; what: Who; locked?: boolean }
  | { do: 'toField'; what: Who; exhausted?: boolean; counters?: [string, Num]; attached?: boolean }
  | { do: 'pump'; who: Who; attack: Num; defense: Num; sign?: [number, number]; keywords?: string[]; gives?: string[]; until?: 'turn' | 'nextTurn' }
  | { do: 'silence'; who: Who; while?: string }
  | { do: 'cant'; who: Who; what: 'block' | 'attack' | 'ready' }
  /** This goes on what was chosen — or, with nothing chosen, on its controller's Lord. */
  | { do: 'attach' }
  // The stack
  | { do: 'counterSpell'; unless?: number }
  | { do: 'castFree'; then?: 'banish' }
  | { do: 'ascend' }
  /** Once more after their next Action, they act again. */
  | { do: 'extraAction' }
  /** Something named for as long as this is in play: a creature type, an affinity, a stat. */
  | { do: 'name'; what?: 'type' | 'affinity'; value?: string }
  /** Attach the Armament that was chosen, for nothing. */
  | { do: 'armIt' }
  | { do: 'search'; what: Filter; to: 'hand' | 'field' }
  // The exception templates (exceptions.ts reads them, special.ts carries them out).
  /** Copy the spell or Edict this is about. `renew`: may make new choices for it, or choose another creature for it. */
  | { do: 'copy'; renew?: 'all' | 'creature' }
  /** What an enemy spell or ability chose, chosen again by you from what it could choose. */
  | { do: 'redirect'; among?: Filter }
  /** "Choose one keyword ability that creature has." */
  | { do: 'pickKeyword' }
  /** This has the keyword picked for as long as what was banished stays banished. */
  | { do: 'borrow' }
  /** The enemy splits these into two piles, named in order. */
  | { do: 'piles'; what: Filter; names: [string, string] }
  /** Only the pile the die names (odd or even) can block this turn. */
  | { do: 'onlyPileBlocks' }
  /** The enemy reveals their hand, to be chosen from. */
  | { do: 'revealHand' }
  /** What was chosen stays revealed, and is watched for, until it's played. */
  | { do: 'mark' }
  /** This card names an enemy. */
  | { do: 'curse' }
  /** This card's options can all be chosen again. */
  | { do: 'resetModes' }
  /** The top card of your deck, revealed: it's what "it" is. */
  | { do: 'revealTop' }
  // Steps the game takes on its own (run.ts), never read off a card.
  | { do: 'discardIt' }
  | { do: 'rolled'; of: Extract<Effect, { do: 'roll' }> }
  /** Which of two results a die keeps: `die` and the two, when it's asked as it comes up. */
  | { do: 'useResult'; die?: number; was?: number; now?: number }
  | { do: 'attachTo'; card: string }
  | { do: 'moveFrom' | 'moveTo'; name: CounterName }
  | { do: 'found'; to: 'hand' | 'field' }
  | { do: 'redirected'; from: string; item: string }
  | { do: 'copied'; renew?: 'all' | 'creature' }
  /** Remembered for the next chant, divine card… */
  | { do: 'nextChantQuick' };

/** What sets a triggered ability off. */
export type Trigger =
  | { on: 'enter'; who: Filter | 'this'; summoned?: boolean; cast?: boolean }
  | { on: 'leave'; who: 'this' }
  | { on: 'die'; who: Filter | 'this' | 'host'; many?: boolean; damagedByThis?: boolean }
  | { on: 'attack'; who: Filter | 'this'; many?: boolean }
  | { on: 'combat' }
  | { on: 'combatEnd' }
  | { on: 'damage'; by: 'this' | 'anyone' | Filter; to: 'enemy' | 'creature'; combat?: boolean }
  /** An enemy chant or ability chose something like this. */
  | { on: 'chosen'; what: Filter }
  /** A card this marked is played. */
  | { on: 'played' }
  | { on: 'life' }
  | { on: 'focusGained' }
  | { on: 'spent'; atLeast: number }
  | { on: 'draw'; nth: number }
  | { on: 'learn' }
  | { on: 'roll' }
  | { on: 'discard'; many?: boolean; /** "an enemy discards" */ enemy?: boolean }
  | { on: 'cast'; what: Filter; /** "…that chooses only one creature" */ single?: Filter }
  | { on: 'edict' }
  | { on: 'exhausted'; what: Filter; yours?: boolean }
  | { on: 'counter'; name: string }
  | { on: 'leyline'; affinity?: string }
  | { on: 'statUp' }
  /** You took an Action. */
  | { on: 'acted' }
  | { on: 'healedTo'; atLeast: number }
  | { on: 'turnStart' }
  | { on: 'turnEnd' };

export interface Cost {
  exhaust?: boolean;
  resonance?: number;
  focus?: number;
  /** "Remove a Blood Counter" */
  counter?: string;
  /** "Sacrifice this", "Sacrifice another creature you control", "Banish this from your dustrealm" */
  sacrifice?: 'this' | Filter;
  banishThis?: boolean;
}

export interface Part {
  kind: 'spell' | 'activated' | 'triggered';
  /** The sentence it was read from, to show. */
  text: string;
  when?: Trigger[];
  /** "The first time each turn", "once each turn", "this triggers only once per turn". */
  once?: boolean;
  /** Works only while your Lord is Ascended. */
  ascended?: boolean;
  if?: Cond[];
  cost?: Cost;
  /** Can be used in a response window for this much more Resonance. */
  intervene?: number;
  /** Used from the Dustrealm. */
  fromDust?: boolean;
  /** "Arm 2": attach this to a creature you control, or to your Lord. */
  arm?: 'creature' | 'lord';
  does: Effect[];
  /** Nothing here could be read past what sets it off: the player carries it out. */
  byHand?: boolean;
  /** Printed with no trigger at all: it happens as this is summoned. */
  bare?: boolean;
}

/**
 * Something that happens in place of something else ("would … instead"). Not
 * on the stack: the rules core checks for these at the moment they matter
 * (lasting.ts).
 */
export type Replacement =
  /** "The first time each turn a source you control would inflict non-combat damage, you may have it inflict damage equal to your INT instead." */
  | { would: 'damage'; text: string; once?: boolean; may?: boolean; combat?: boolean; n: Num }
  /** "The first time this would be sacrificed, reset all options instead." */
  | { would: 'sacrifice'; text: string; first?: boolean; ascended?: boolean; does: Effect[] };

/** A whole card, as far as it could be read. */
export interface CardParts {
  /** Things that happen in place of others. */
  replace?: Replacement[];
  /** "You may choose to not ready this at the start of the turn": kept exhausted while something lasts only as long as it is. */
  staysDown?: boolean;
  /** What a Chant does as it resolves. */
  spell?: Part;
  activated: Part[];
  triggered: Part[];
  /** Intervene N on the spell itself. */
  intervene?: number;
  reassemble?: number;
  /** "As you cast this, sacrifice…" */
  also?: Cost;
  /** "You may pay an additional…" */
  optional?: number;
  /** Castable from the Dustrealm on a turn you've gained this much life. */
  blessed?: { life: number; counter?: string };
  castIf?: Cond[];
  /** Sentences the game doesn't know, for the player to carry out. */
  unread: string[];
}
