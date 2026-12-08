import type { Affinity } from '../data/affinities';
import type { CardTemplate } from '../data/placeholderCards';
import { getUniversalCardIndex } from '../deck/cardPool';
import { expandDeckToTemplates } from '../deck/instantiate';
import type { Deck } from '../deck/types';
import { buildGoldfishStateFromDeck, buildInitialStateFromCardLists } from '../engine/initialState';
import { nextMatchGame, winsOf } from '../engine/match';
import type { CardInstance, GameState, PlayerId } from '../engine/types';

// Builds the next game of a match once both players have submitted their
// decks: fresh shuffles of those decks, the match carried forward, and the
// last game's loser choosing who takes the Initiative. Goldfish does this
// locally; online, one client publishes it as the room's next game epoch
// (MatchFlow.tsx's useNextGameDriver).

function templateOf(c: CardInstance): CardTemplate {
  return {
    name: c.name,
    type: c.type,
    affinity: (c.affinity ?? 'Prismatic') as Affinity,
    cost: c.cost,
    power: c.power,
    toughness: c.toughness,
    rulesText: c.rulesText,
    flavorText: c.flavorText,
    rarity: c.rarity,
    set: c.set,
    entersReady: c.entersReady,
    imageUrl: c.imageUrl,
    backImageUrl: c.backImageUrl,
    backRulesText: c.backRulesText,
  };
}

/**
 * A player's cards with no deck to rebuild from (a random Goldfish pool):
 * the same cards again, as they were dealt at the start of the last game —
 * `base` is that game's opening state, before anything changed hands.
 */
function cardsFromBase(base: GameState, owner: PlayerId): { lordTemplate: CardTemplate; cards: CardTemplate[] } | null {
  const mine = Object.values(base.cards).filter((c) => c.owner === owner && c.type !== 'Token');
  const lord = mine.find((c) => c.zone === 'nexusLord');
  if (!lord) return null;
  return { lordTemplate: templateOf(lord), cards: mine.filter((c) => c !== lord).map(templateOf) };
}

function cardsFor(deck: Deck | null, base: GameState, owner: PlayerId, index: Map<string, CardTemplate>) {
  return deck ? expandDeckToTemplates(deck, index) : cardsFromBase(base, owner);
}

/** The next game of the match `prev` belongs to; `base` is the opening state `prev` was played from. */
export function buildNextGame(prev: GameState, base: GameState): GameState {
  if (!prev.match) throw new Error('Not a match game.');
  const match = nextMatchGame(prev.match);
  const index = getUniversalCardIndex();
  const p1 = cardsFor(match.decks.p1, base, 'p1', index);
  const p2 = cardsFor(match.decks.p2, base, 'p2', index);
  if (!p1) throw new Error('No cards to build the next game from.');

  const state = p2
    ? buildInitialStateFromCardLists({
        p1Name: prev.players.p1.name,
        p2Name: prev.players.p2.name,
        p1LordTemplate: p1.lordTemplate,
        p1Cards: p1.cards,
        p2LordTemplate: p2.lordTemplate,
        p2Cards: p2.cards,
      })
    : buildGoldfishStateFromDeck({ p1Name: prev.players.p1.name, p1LordTemplate: p1.lordTemplate, p1Cards: p1.cards });
  state.players.p2.name = prev.players.p2.name;

  const name = (p: PlayerId) => prev.players[p].name;
  const score = `${winsOf(match, 'p1')}–${winsOf(match, 'p2')}`;
  state.log[0] = {
    ...state.log[0],
    message: `Game ${match.game} of the match begins (${name('p1')} ${score} ${name('p2')})`,
  };
  state.log.push({
    id: 'log_match_chooser',
    timestamp: state.log[0].timestamp,
    player: null,
    message: `${name(match.chooser)} lost the last game and chooses who takes the Initiative`,
    kind: 'action',
  });
  state.match = match;
  return state;
}
