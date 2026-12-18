import type { CardInstance, GameState, PlayerId, TurnTrigger } from './types';
import { startsWithSomething } from './pending';
import { startsIdle } from './rules/triggers';

// Start-of-turn triggers. When a new turn begins (everything readies, both
// players draw), every face-up permanent whose ability starts "At the start
// of turn…" / "At the beginning of the turn…" lines up as a trigger. The
// player with Initiative resolves theirs first, then the other player; the
// Action Phase waits until both are done (TurnTriggers.tsx shows them, and
// Pass is held until the queue is empty).
//
// This only finds which cards have one, and lines them up. Clicking one
// carries it out (pending.ts startOfTurn); one the game can't read, the
// player does by hand and then clicks off.

/** "At the start of (the|each) turn" / "At the beginning of (the) turn", as an ability's opening — or "When this enters the field and at the start of the turn". */
const TRIGGER = /at the (?:start|beginning) of (?:the |each |your )?turn/gi;

/** An ability that only works while its owner's Lord is Ascended: "{ascendedcorruption}At the start…" (also the "{acenddedprimal}" spelling). */
const ASCENDED_ONLY = /\{a(?:sc|cen)[a-z]*\}\s*$/i;

/** The ability text that's live: a Nexus Lord's current side. */
function liveText(card: CardInstance): string {
  return (card.zone === 'nexusLord' && card.isFlipped ? card.backRulesText : card.rulesText) ?? '';
}

export function hasTurnStartTrigger(card: CardInstance, lordAscended: boolean): boolean {
  if (card.faceDown) return false;
  // Suspended Animation: the creature it returned loses an Animation counter each turn.
  if ((card.counters.Animation ?? 0) > 0) return true;
  const text = liveText(card);
  for (const m of text.matchAll(TRIGGER)) {
    const before = text.slice(0, m.index);
    // It opens an ability (start of the text, a sentence, a line or a box),
    // or joins one ("When this enters the field and at the start of the
    // turn") — not a rule that just mentions the moment ("It doesn't ready
    // at the start of turn").
    const opens = /(?:^|[.!:;)\]}"*\n\u2014]|\band)\s*$/i.test(before);
    if (!opens) continue;
    // An {ascended} box on a Lord's front is its Ascend condition, not an
    // ability that waits for it.
    const lordFront = card.zone === 'nexusLord' && !card.isFlipped;
    if (!lordFront && ASCENDED_ONLY.test(before) && !lordAscended) continue;
    return true;
  }
  return false;
}

const ZONE_ORDER: Record<string, number> = { nexusLord: 0, leylineRow: 1, field: 2 };

/** This turn's triggers in the order they resolve: Initiative's first — Lord, Leylines, then the field. */
export function collectTurnTriggers(state: GameState): TurnTrigger[] {
  const cards = Object.values(state.cards);
  const order: PlayerId[] = [state.initiative, state.initiative === 'p1' ? 'p2' : 'p1'];
  const out: TurnTrigger[] = [];
  for (const player of order) {
    const lordAscended = !!cards.find((c) => c.owner === player && c.zone === 'nexusLord')?.isFlipped;
    cards
      .filter((c) => c.owner === player && c.zone in ZONE_ORDER && hasTurnStartTrigger(c, lordAscended))
      // A Lord's, when the game knows there's nothing for it to do this turn, stays quiet.
      .filter((c) => c.zone !== 'nexusLord' || startsWithSomething(state, c) !== false)
      // Nor one whose condition isn't met.
      .filter((c) => c.zone === 'nexusLord' || state.scripted || (c.counters.Animation ?? 0) > 0 || !startsIdle(state, c))
      .sort((a, b) => ZONE_ORDER[a.zone] - ZONE_ORDER[b.zone] || a.position.x - b.position.x || a.zoneIndex - b.zoneIndex)
      .forEach((c) => out.push({ cardId: c.id, player }));
  }
  return out;
}

/** Whose triggers are resolving now (the front of the queue), or null when there are none. */
export function resolvingPlayer(state: GameState | null): PlayerId | null {
  return state?.turnTriggers?.[0]?.player ?? null;
}
