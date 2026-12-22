import { getUniversalCardIndex } from '../deck/cardPool';
import { expandDeckToTemplates } from '../deck/instantiate';
import type { Deck } from '../deck/types';
import type { CardTemplate } from '../data/placeholderCards';
import { makeCard } from '../engine/initialState';
import { seededShuffle } from '../engine/rng';
import type { CardInstance, GameState, PlayerId } from '../engine/types';

// The tutorial's two decks, and the game they open. Both are legal 50-card
// decks (no Champions, Imbued Leylines, Relics, dice or second affinity),
// but neither is shuffled at the top: each player's opening hand and first
// draws are stacked so the guided game (script.ts) plays out the same way
// every time. Everything below the stacked cards is shuffled as usual.

export const TUTORIAL_PLAYER_DECK: Deck = {
  name: 'Knights of Lumoria',
  affinity: 'Divinity',
  nexusLordName: 'Curasais, Knight of Lumoria',
  entries: [
    { key: 'Divinity::Dawnsong Acolyte', count: 3 },
    { key: 'Divinity::Faithbound Sister', count: 3 },
    { key: 'Divinity::Knight of the Final Light', count: 3 },
    { key: 'Divinity::Echoing Prayer', count: 3 },
    { key: 'Divinity::Vindicator of Seris', count: 3 },
    { key: 'Prismatic::Shardling Skitterer', count: 3 },
    { key: "Divinity::Light's Protectorate", count: 3 },
    { key: 'Divinity::Holy Fire', count: 3 },
    { key: 'Divinity::Radiant Surge', count: 3 },
    { key: 'Divinity::For Lumoria!', count: 3 },
    { key: 'Divinity::Leyline of Divinity', count: 20 },
  ],
};

export const TUTORIAL_OPPONENT_DECK: Deck = {
  name: 'The Bone Legion',
  affinity: 'Corruption',
  nexusLordName: 'Khaz, Warlord of Bone',
  entries: [
    { key: 'Corruption::Duskfall Rats', count: 3 },
    { key: 'Corruption::Hollow Shade', count: 3 },
    { key: 'Corruption::Bonefield Watcher', count: 3 },
    { key: 'Corruption::Crimson Servant', count: 3 },
    { key: 'Corruption::Protector of the Veil', count: 3 },
    { key: 'Corruption::Oathbound Skirmisher', count: 3 },
    { key: 'Corruption::Crimson Hierophant', count: 3 },
    { key: 'Corruption::Thornspire Wraith', count: 3 },
    { key: 'Corruption::Flesh for Favor', count: 3 },
    { key: 'Corruption::Tempting Fragment', count: 3 },
    { key: 'Corruption::Leyline of Corruption', count: 20 },
  ],
};

/** The cards the script plays, by the id each is given. */
export const C = {
  lord: 'tut-p1-lord',
  acolyte: 'tut-p1-acolyte',
  knight: 'tut-p1-knight',
  skitterer: 'tut-p1-skitterer',
  holyFire: 'tut-p1-holy-fire',
  forLumoria: 'tut-p1-for-lumoria',
  knight2: 'tut-p1-knight-2',
  prayer: 'tut-p1-prayer',
  khaz: 'tut-p2-lord',
  watcher: 'tut-p2-watcher',
  shade: 'tut-p2-shade',
  wraith: 'tut-p2-wraith',
  skirmisher: 'tut-p2-skirmisher',
  skirmisher2: 'tut-p2-skirmisher-2',
  fragment: 'tut-p2-fragment',
} as const;

/** One stacked card: its name, and its id when the script refers to it. */
type Stacked = [name: string, id?: string];

const OPENING_HAND = 6;
const L1 = 'Leyline of Divinity';
const L2 = 'Leyline of Corruption';

/** The first 6 are the opening hand; then one is drawn each turn. */
const PLAYER_TOP: Stacked[] = [
  [L1],
  [L1],
  [L1],
  ['Dawnsong Acolyte', C.acolyte],
  ['Knight of the Final Light', C.knight],
  ['Shardling Skitterer', C.skitterer],
  ['Holy Fire', C.holyFire],
  [L1],
  ['Knight of the Final Light', C.knight2],
  ['For Lumoria!', C.forLumoria],
  [L1],
  ['Echoing Prayer', C.prayer],
];
const OPPONENT_TOP: Stacked[] = [
  [L2],
  [L2],
  [L2],
  ['Bonefield Watcher', C.watcher],
  ['Hollow Shade', C.shade],
  ['Oathbound Skirmisher', C.skirmisher],
  [L2],
  [L2],
  // Bonefield Watcher mills these two on turn 2.
  ['Duskfall Rats'],
  ['Crimson Hierophant'],
  ['Tempting Fragment', C.fragment],
  ['Oathbound Skirmisher', C.skirmisher2],
  [L2],
  ['Thornspire Wraith', C.wraith],
];

function stackDeck(owner: PlayerId, deck: Deck, top: Stacked[], lordId: string, index: Map<string, CardTemplate>, seed: number): CardInstance[] {
  const { lordTemplate, cards } = expandDeckToTemplates(deck, index);
  const rest = [...cards];
  const stacked = top.map(([name, id]) => {
    const at = rest.findIndex((t) => t.name === name);
    if (at < 0) throw new Error(`The tutorial needs "${name}" in ${deck.name}.`);
    return { tmpl: rest.splice(at, 1)[0], id };
  });
  const bottom = seededShuffle(rest, seed).result.map((tmpl) => ({ tmpl, id: undefined }));
  const lord = { ...makeCard(owner, 'nexusLord', 0, lordTemplate), id: lordId };
  return [
    lord,
    ...[...stacked, ...bottom].map(({ tmpl, id }, i) => {
      const inHand = i < OPENING_HAND;
      const card = makeCard(owner, inHand ? 'hand' : 'deck', inHand ? i : i - OPENING_HAND, tmpl);
      return id ? { ...card, id } : card;
    }),
  ];
}

export function buildTutorialState(): GameState {
  const index = getUniversalCardIndex();
  const seed = Date.now() % 2147483647;
  const all = [
    ...stackDeck('p1', TUTORIAL_PLAYER_DECK, PLAYER_TOP, C.lord, index, seed),
    ...stackDeck('p2', TUTORIAL_OPPONENT_DECK, OPPONENT_TOP, C.khaz, index, seed + 1),
  ];
  return {
    players: {
      p1: { id: 'p1', name: 'Player 1', health: 20, focus: 0, resonance: 0, mulligan: 'pending' },
      p2: { id: 'p2', name: 'Khaz', health: 20, focus: 0, resonance: 0, mulligan: 'done' },
    },
    cards: Object.fromEntries(all.map((c) => [c.id, c])),
    turn: 1,
    initiative: 'p1',
    actionHolder: 'p1',
    arrows: {},
    log: [{ id: 'log_start', timestamp: Date.now(), player: null, message: 'The tutorial begins.', kind: 'action' }],
    // Two seats, with the other hand face down, as online (the script plays p2).
    mode: 'hotseat',
    rngState: seed,
  };
}
