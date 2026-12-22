import type { Deck } from '../deck/types';
import { rollDie } from './rng';
import type { GameState, LogEntry, MatchState, PlayerId } from './types';

// A match is best of three, first to two game wins:
//
//  1. Game 1 opens with a d6 each (ties roll again); the winner chooses who
//     takes the Initiative. Games 2 and 3: the loser of the last game chooses.
//  2. The mulligan follows the choice.
//  3. A game ends when a player concedes (or, online, when one who has been
//     gone a while has the match claimed from them: that ends all of it). Unless that decides the match,
//     both players sideboard and submit their decks; once both have, the next
//     game is built from those decks (match/nextGame.ts).
//
// All of it is plain game state driven by actions, so it replays, undoes
// and syncs online like every other move.

export const WINS_NEEDED = 2;

export const otherPlayer = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

export const winsOf = (m: MatchState, p: PlayerId): number => m.winners.filter((w) => w === p).length;

/** This game has ended (someone conceded, or left). */
export const gameDecided = (m: MatchState): boolean => m.winners.length >= m.game || !!m.left;

export function matchWinner(m: MatchState): PlayerId | null {
  if (m.left) return otherPlayer(m.left);
  if (winsOf(m, 'p1') >= WINS_NEEDED) return 'p1';
  if (winsOf(m, 'p2') >= WINS_NEEDED) return 'p2';
  return null;
}

/** The chooser hasn't decided who takes the Initiative yet. */
export const choosingInitiative = (m: MatchState | undefined): boolean => !!m && !m.first;

/** The opening-hand mulligan waits for the Initiative choice, and stops once the game is over. */
export const mulliganHeld = (m: MatchState | undefined): boolean => !!m && (!m.first || gameDecided(m));

/** Between games: this one's over and the match isn't. */
export const sideboarding = (m: MatchState | undefined): boolean => !!m && gameDecided(m) && !matchWinner(m);

export const hasSubmitted = (m: MatchState, p: PlayerId): boolean => !!m.submitted && p in m.submitted;

/** Both players have submitted their decks — time to build the next game. */
export const readyForNextGame = (m: MatchState | undefined): boolean =>
  !!m && sideboarding(m) && hasSubmitted(m, 'p1') && hasSubmitted(m, 'p2');

/**
 * A deck submitted between games is the one the player brought, re-split:
 * the same Nexus Lord and the same cards across main deck and sideboard.
 * Anything else (a stale or buggy client) is refused — the next game is
 * built from it, and an unbuildable deck would stall the match.
 */
export function isResplitOf(submitted: Deck, original: Deck): boolean {
  if (submitted.affinity !== original.affinity || submitted.nexusLordName !== original.nexusLordName) return false;
  if (!Array.isArray(submitted.entries)) return false;
  const tally = new Map<string, number>();
  const add = (entries: Deck['entries'] | undefined, sign: 1 | -1) => {
    for (const e of entries ?? []) {
      if (typeof e?.key !== 'string' || !Number.isInteger(e.count) || e.count < 0) return false;
      tally.set(e.key, (tally.get(e.key) ?? 0) + sign * e.count);
    }
    return true;
  };
  if (!add(original.entries, 1) || !add(original.sideboard, 1)) return false;
  if (!add(submitted.entries, -1) || !add(submitted.sideboard, -1)) return false;
  for (const n of tally.values()) if (n !== 0) return false;
  return true;
}

const ROLL_ROUNDS_MAX = 12;

/**
 * Turns a freshly built game into game 1 of a match: each player rolls a d6
 * (again on a tie) from the game's own seeded rng, and the higher roll
 * chooses who takes the Initiative. Logged for the record; the dice
 * themselves are thrown on screen by the match flow (MatchFlow.tsx).
 */
export function startMatch(state: GameState, decks: Record<PlayerId, Deck | null>): GameState {
  let seed = state.rngState;
  const roll: [number, number][] = [];
  for (;;) {
    const a = rollDie(6, seed);
    const b = rollDie(6, a.nextSeed);
    seed = b.nextSeed;
    roll.push([a.result, b.result]);
    if (a.result !== b.result || roll.length >= ROLL_ROUNDS_MAX) break;
  }
  const [last1, last2] = roll[roll.length - 1];
  const chooser: PlayerId = last1 >= last2 ? 'p1' : 'p2';
  const name = (p: PlayerId) => state.players[p].name;
  const at = state.log[0]?.timestamp ?? 0;
  const lines: LogEntry[] = roll.map(([a, b], i) => ({
    id: `log_match_roll_${i}`,
    timestamp: at,
    player: null,
    message: `Roll for the Initiative: ${name('p1')} ${a}, ${name('p2')} ${b}${a === b ? ' — a tie, roll again' : ''}`,
    kind: 'action',
  }));
  lines.push({
    id: 'log_match_chooser',
    timestamp: at,
    player: null,
    message: `${name(chooser)} wins the roll and chooses who takes the Initiative`,
    kind: 'action',
  });
  return {
    ...state,
    rngState: seed,
    log: [...state.log, ...lines],
    match: { game: 1, winners: [], chooser, roll, decks },
  };
}

/** The match carried into the next game, once both players have submitted their decks. */
export function nextMatchGame(m: MatchState): MatchState {
  const lastWinner = m.winners[m.winners.length - 1];
  return {
    game: m.game + 1,
    winners: [...m.winners],
    chooser: otherPlayer(lastWinner),
    decks: {
      p1: m.submitted?.p1 !== undefined ? m.submitted.p1 : m.decks.p1,
      p2: m.submitted?.p2 !== undefined ? m.submitted.p2 : m.decks.p2,
    },
  };
}
