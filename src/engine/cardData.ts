import { CARD_DRAFTS_SNAPSHOT } from '../data/cardDraftsSnapshot';
import { getTokenPool } from '../data/cardPools';
import { fnv1a } from './checksum';
import { ENGINE_PROTOCOL } from './protocol';
import type { OnlineRules } from './types';

// The rules an online game is played by are the engine's (protocol.ts) and the
// published cards': the engine looks up creature types, Interrupts, a Lord's
// Intelligence and Leadership, and the tokens a card conjures, in this copy of
// the card data. Two players a card sync apart would see different games. So
// what the engine reads of it has a fingerprint, compared like the protocol.
//
// Only what can change a game counts: new art or flavor text doesn't.

let made: string | null = null;

export function cardDataHash(): string {
  made ??= fnv1a(
    JSON.stringify([
      CARD_DRAFTS_SNAPSHOT.map((c) => [c.name, c.type, c.secondaryTypes, c.affinity, c.attack, c.intelligence, c.leadership]).sort(byText),
      getTokenPool()
        .map((t) => [t.name, t.type, t.affinity, t.cost, t.power, t.toughness, t.xStats, t.rulesText])
        .sort(byText),
    ]),
  );
  return made;
}

/** An order that doesn't hang on the order the cards were published in. */
function byText(a: unknown[], b: unknown[]): number {
  const [x, y] = [JSON.stringify(a), JSON.stringify(b)];
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The rules this copy of the app plays by. */
export const myRules = (): OnlineRules => ({ protocol: ENGINE_PROTOCOL, cards: cardDataHash() });

export const sameRules = (r: OnlineRules | null | undefined): boolean => !!r && r.protocol === ENGINE_PROTOCOL && r.cards === cardDataHash();
