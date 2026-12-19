import { create } from 'zustand';
import { isCreature } from '../engine/creatureTypes';
import { statsOf } from '../engine/stats';
import type { CardInstance, GameState, PlayerId } from '../engine/types';

// While combat is being shown, the board's numbers keep pace with it: the game
// has already dealt everything, but life totals and creatures' stats are held
// back here (CombatFx.tsx) and change as each blow lands and each trigger
// resolves. A number is only held while the game still says what it did when
// the showing began, so anything done since is never hidden.

/** A creature's attack, defense and damage, as one value to compare. */
export function statLine(state: GameState | null | undefined, id: string): string | null {
  const card = state?.cards[id];
  const stats = card && isCreature(card) ? statsOf(state!, card) : null;
  return stats ? `${stats.attack}/${stats.defense}/${card!.damage ?? 0}` : null;
}

/**
 * The two numbers drawn on a creature: gold as printed, green when raised, red
 * when lowered. Defense is what's left of it after damage.
 */
export function statTones(card: CardInstance, line: string) {
  const [attack, defense, damage] = line.split('/').map(Number);
  const tone = (n: number, printed: number | undefined) => (printed === undefined || n === printed ? '' : n > printed ? 'is-up' : 'is-down');
  return {
    attack: { n: attack, tone: tone(attack, card.power) },
    defense: { n: defense - damage, tone: damage ? 'is-down' : tone(defense, card.toughness), full: defense, damage },
  };
}

export interface Numbers {
  health: Record<PlayerId, number>;
  lines: Record<string, string | null>;
}

export function numbersOf(state: GameState): Numbers {
  const lines: Numbers['lines'] = {};
  Object.values(state.cards).forEach((c) => c.zone === 'field' && (lines[c.id] = statLine(state, c.id)));
  return { health: { p1: state.players.p1.health, p2: state.players.p2.health }, lines };
}

export const useShown = create<{ now: Numbers | null; final: Numbers | null }>(() => ({ now: null, final: null }));

/** A player's life total, as far as combat has been shown. */
export function useShownHealth(player: PlayerId, health: number): number;
export function useShownHealth(player: PlayerId, health: number | undefined): number | undefined;
export function useShownHealth(player: PlayerId, health: number | undefined): number | undefined {
  return useShown((s) => (s.now && s.final?.health[player] === health ? s.now.health[player] : health));
}

/** A creature's numbers, likewise. */
export const useShownLine = (id: string, line: string | null): string | null => useShown((s) => (s.now && s.final?.lines[id] === line ? (s.now.lines[id] ?? line) : line));
