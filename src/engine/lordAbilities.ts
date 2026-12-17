import { Fx, affinityOf, all, counters, creatures, isCreature, isType, lordOf, permanents, zone, type Ctx, type Pick } from './effects';
import { canPayResonance, tallyOf } from './boardOps';
import { playerStat, statsOf } from './stats';
import type { Action } from './actions';
import type { CardInstance, GameState, PlayerId, TurnUse } from './types';

// Every Nexus Lord, as the game plays them: the Edict, Signature and Ultimate
// of each side, its static abilities, and how it Ascends. Each entry is its
// card's text, carried out with the building blocks in effects.ts.
//
// The card is the authority, and nothing here is read off it: when a Lord's
// text changes in the Card Editor, its entry here has to change to match.
// LORD_TEXT (lordText.ts) keeps the wording each entry was written from, and
// a Lord whose card no longer matches it is played by hand until it's updated.
//
// Abilities are used from the Lord's menu (pending.ts lordMenu). Triggers
// watch what each action changed (Ev) and happen on their own, stopping for
// the player only when there's something to choose. A few hang on combat,
// which the board only partly sees: those can also be used by hand from the
// menu (`manual`).

/** A question's answers, as buttons. 0 always means no. */
export interface Option {
  label: string;
  value: number;
  /** Can't be pressed, and why. */
  off?: string | false;
}

export interface Step {
  /** What it does, in words. */
  text: string | ((c: Ctx) => string);
  picks?: Pick[];
  options?: (c: Ctx) => Option[];
  /** The player can turn it down. */
  may?: boolean;
  run: (x: Fx) => void;
  /** Turned down. */
  skip?: (x: Fx) => void;
}

/** What a trigger carries along from what set it off. */
export interface Carried {
  n?: number;
  cardIds?: string[];
  picks?: string[][];
}

export interface Ability extends Step {
  id: string;
  kind: 'edict' | 'signature' | 'ultimate' | 'ability' | 'trigger';
  name: string;
  text: string;
  focus?: number;
  resonance?: number;
  /** Counters removed from the Lord to use it. */
  counters?: [name: string, n: number];
  /** The rest of the cost, paid with what was chosen: creatures sacrificed, counters taken off them. */
  payWith?: (x: Fx) => void;
  /** A trigger: did this just happen (or how many times)? */
  on?: (e: Ev) => boolean | number;
  carry?: (e: Ev) => Carried;
  /** "The first time each turn", "once each turn". */
  once?: boolean;
  /** A trigger that can be used from the menu when the game missed it. */
  manual?: boolean;
  /** When this is false there's nothing to ask, and it passes by. */
  when?: (c: Ctx) => boolean;
  /** Where it goes on to after a choice partway through. */
  steps?: Record<string, Step>;
}

export interface Side {
  abilities: Ability[];
  /** The start-of-turn trigger, clicked off the stack (TurnTriggers.tsx). */
  startOfTurn?: Ability;
  /** As the turn ends. */
  endOfTurn?: (x: Fx) => void;
}

export interface LordDef {
  ascend: {
    /** Ascension counters needed; without it, the Lord Ascends the moment `met` is true. */
    need?: number;
    text: string;
    reward: string;
    on?: (e: Ev) => boolean | number;
    once?: boolean;
    met?: (state: GameState, me: PlayerId) => boolean;
    run: (x: Fx) => void;
    /** Something that may count, but the board can't tell: the player is asked this. */
    maybe?: (e: Ev) => boolean;
    question?: string;
  };
  front: Side;
  back: Side;
}

/** What an action changed, seen from one player's side. */
export interface Ev {
  prev: GameState;
  next: GameState;
  action: Action | null;
  me: PlayerId;
  enemy: PlayerId;
  /** Who did it: the player acting, or whose ability it was. */
  by: PlayerId;
  /** This player's creatures that died, as they were. */
  died: CardInstance[];
  /** Creatures that entered the field under this player's control. */
  entered: CardInstance[];
  /** The turn's tally before and after. */
  was: TurnUse;
  use: TurnUse;
  /** This player's creatures that have just attacked, and the enemy's. */
  attacks: CardInstance[];
  enemyAttacks: CardInstance[];
  /** Counters moved onto cards rather than put there, by `${cardId}|${counter}`. */
  moved: Map<string, number>;
}

/** How many of this counter were just put on cards like `pick`. */
function countersAdded(e: Ev, name: string, pick: (c: CardInstance) => boolean): number {
  let total = 0;
  for (const c of Object.values(e.next.cards)) {
    if (!pick(c)) continue;
    const before = e.prev.cards[c.id];
    total += Math.max(0, counters(c, name) - (before && before.zone === c.zone ? counters(before, name) : 0) - (e.moved.get(`${c.id}|${name}`) ?? 0));
  }
  return total;
}

/** Just reached `at` this turn. */
const rose = (a: number | undefined, b: number | undefined, at = 1) => (a ?? 0) < at && (b ?? 0) >= at;

const PLUS = '+1/+1';

// ---------- Choices that come up again and again ----------

const mine = (prompt: string, max = 1, types: string[] = [], min = 1): Pick => ({
  prompt,
  min,
  max,
  none: types.length ? `You control no ${types.join(' or ')}` : 'You control no creatures',
  legal: (c) => creatures(c.state, c.me, ...types),
});
const anyCreature = (prompt: string): Pick => ({ prompt, min: 1, max: 1, none: 'There are no creatures', legal: (c) => creatures(c.state, null) });
const enemyCreature = (prompt: string, max = 1, min = 1): Pick => ({ prompt, min, max, none: 'The enemy has no creatures', legal: (c) => creatures(c.state, c.enemy) });

/** The enemy, as something to choose: a Lord's card stands for its player. */
const enemyOf = (c: Ctx): CardInstance[] => {
  const lord = lordOf(c.state, c.enemy);
  return lord ? [lord] : [];
};
const creatureOrEnemy = (prompt: string): Pick => ({ prompt, min: 1, max: 1, none: 'There is nothing to choose', legal: (c) => [...creatures(c.state, null), ...enemyOf(c)] });
const permanentOrEnemy = (prompt: string, max = 1): Pick => ({ prompt, min: 1, max, none: 'There is nothing to choose', legal: (c) => [...permanents(c.state), ...enemyOf(c)] });

const payOne =
  (yes: string) =>
  (c: Ctx): Option[] => [
    { label: `Pay 1 Resonance: ${yes}`, value: 1, off: !canPayResonance(c.state, c.who, 1) && 'Not enough Resonance' },
    { label: 'Don’t', value: 0 },
  ];

// ---------- Steps any ability can stop at ----------

export const COMMON: Record<string, Step> = {
  learn: {
    text: (c) => `Learn ${c.n}: look at the top ${c.n === 1 ? 'card' : `${c.n} cards`} of your deck.`,
    picks: [
      {
        prompt: 'Choose any to put on the bottom of your deck, or keep them on top',
        min: 0,
        max: (c) => c.n,
        list: true,
        legal: (c) => zone(c.state, c.me, 'deck').slice(0, c.n),
      },
    ],
    run: (x) => {
      const ids = (x.picks[0] ?? []).filter((id) => x.card(id)?.zone === 'deck');
      toBottom(x, ids);
      // The ones kept, in the order they were put back: the last one down is on top.
      const kept = x.n - ids.length;
      const order = (x.picks[1] ?? []).filter((id) => !ids.includes(id));
      const top = zone(x.state, x.me, 'deck').slice(0, kept);
      if (order.length === kept && new Set(order).size === kept && top.every((c) => order.includes(c.id))) {
        const places = top.map((c) => c.zoneIndex);
        [...order].reverse().forEach((id, i) => (x.state.cards[id].zoneIndex = places[i]));
      }
      x.log(`${x.name(x.me)} ${[kept ? `keeps ${kept} on top` : '', ids.length ? `puts ${ids.length} on the bottom` : ''].filter(Boolean).join(' and ')}`);
    },
  },
  dies: {
    text: (c) => {
      const card = c.state.cards[c.cardIds[0]];
      return card ? `${card.name} has ${card.damage ?? 0} damage on it, and its defense may be higher than printed. Does it die?` : 'Does it die?';
    },
    options: () => [
      { label: 'It dies', value: 1 },
      { label: 'It survives', value: 0 },
    ],
    run: (x) => void x.kill(x.card(x.cardIds[0])),
  },
  /** Ascension: did the thing the board can't be sure of count? */
  counted: {
    text: '',
    options: () => [
      { label: 'Yes: Ascension counter', value: 1 },
      { label: 'No', value: 0 },
    ],
    run: (x) => {
      (tallyOf(x.state, x.me).once ??= []).push('ascend');
      x.counter(x.lord, 'Ascension');
    },
  },
};

function toBottom(x: Fx, ids: string[]) {
  const deck = zone(x.state, x.me, 'deck');
  let last = deck.length ? deck[deck.length - 1].zoneIndex : 0;
  ids.forEach((id) => {
    last += 1;
    x.state.cards[id].zoneIndex = last;
  });
}

// ---------- Pieces of one Lord or two ----------

const ELVES = ['Elf', 'Soldier'];
const COIL = ['Elemental', 'Spawn', 'Beast'];

/** The total attack of this player's Elves and Soldiers (Aelorian). */
const ranks = (state: GameState, me: PlayerId) => creatures(state, me, ...ELVES).reduce((n, c) => n + (statsOf(state, c)?.attack ?? 0), 0);

const coilAttack: Ability = {
  id: 'attack',
  kind: 'trigger',
  name: 'Two or more attack',
  text: 'When two or more Elementals, Spawns or Beasts you control attack, choose a creature: it can’t block this turn.',
  once: true,
  manual: true,
  on: (e) => {
    const n = (list: string[] | undefined) => (list ?? []).filter((id) => e.next.cards[id] && isType(e.next.cards[id], ...COIL)).length;
    return n(e.was.attacked) < 2 && n(e.use.attacked) >= 2;
  },
  when: (c) => creatures(c.state, c.enemy).length > 0,
  picks: [anyCreature('Choose a creature: it can’t block this turn')],
  run: (x) =>
    x.chosen().forEach((c) => {
      x.until(c, { note: 'Can’t block' });
      x.log(`${c.name} can't block this turn`);
    }),
};

// Xalith: dice.

const spawnify = (x: Fx) =>
  x.chosen().forEach((c) => {
    x.until(c, { spawn: true });
    x.log(`${c.name} becomes a 1/1 chaotic Spawn with no abilities until end of turn`);
  });

/** A die's final result: what Xalith's Ascension counts. */
function settleDie(x: Fx, n: number) {
  (tallyOf(x.state, x.me).finals ??= []).push(n);
}

const bend = (after: (x: Fx, die: number) => void): Step => ({
  text: (c) => `You rolled a ${c.n}. Change it by 1?`,
  options: (c) => [
    { label: `Make it ${c.n - 1}`, value: 1, off: c.n <= 1 && 'It’s already 1' },
    { label: `Keep ${c.n}`, value: 0 },
    { label: `Make it ${c.n + 1}`, value: 2, off: c.n >= 6 && 'It’s already 6' },
  ],
  run: (x) => {
    const die = x.n + (x.option === 1 ? -1 : 1);
    (tallyOf(x.state, x.me).once ??= []).push('Xalith:bend');
    x.log(`${x.name(x.me)} makes the ${x.n} a ${die}`);
    settleDie(x, die);
    after(x, die);
  },
  skip: (x) => {
    settleDie(x, x.n);
    after(x, x.n);
  },
});
const bent = (state: GameState, me: PlayerId) => !!state.turnUse?.[me]?.once?.includes('Xalith:bend');

const splash = (from: number) => (x: Fx, die: number) => {
  if (die >= from) enemyOf(x).forEach((c) => x.damage(c, 1));
};

/** Xalith's own rolls. Ascended, the turn's first also does 1 damage to each enemy. */
function xalithRolls(x: Fx, dice: number): { total: number; first: boolean } {
  const first = !x.state.turnUse?.[x.me]?.rolled;
  let total = 0;
  for (let i = 0; i < dice; i += 1) total += x.roll();
  if (first && x.lord.isFlipped) enemyOf(x).forEach((c) => x.damage(c, 1));
  return { total, first };
}

/** A die the player rolled themselves, for a card: Xalith can still bend it. */
const rolledByHand = (ascended: boolean): Ability => ({
  id: 'rolled',
  kind: 'trigger',
  name: ascended ? 'First roll each turn' : 'When you roll a die',
  text: ascended ? 'You may change one result by 1, and Xalith inflicts 1 damage to each enemy.' : 'Once each turn, you may change the result by 1.',
  on: (e) => e.action?.type === 'ROLL_DICE' && e.action.sides === 6 && e.by === e.me,
  carry: (e) => ({ n: e.use.lastRoll }),
  run: (x) => {
    const first = x.state.turnUse?.[x.me]?.rolled === 1;
    if (ascended && first) enemyOf(x).forEach((c) => x.damage(c, 1));
    if (ascended ? first : !bent(x.state, x.me)) x.ask('bend', { n: x.n });
    else settleDie(x, x.n);
  },
  steps: { bend: bend((x, die) => x.log(`The final result is ${die}`)) },
});

// Valthorian: discards.

const discardStep = (ascended: boolean): Step => ({
  text: 'Discard a card.',
  picks: [{ prompt: 'Choose a card to discard', min: 1, max: 1, list: true, legal: (c) => zone(c.state, c.who, 'hand') }],
  run: (x) => {
    const card = x.card(x.picks[0]?.[0]);
    if (!card || card.zone !== 'hand' || card.owner !== x.who) return;
    x.log(`${x.name(x.who)} discards ${card.name}`);
    x.discard(card);
    (tallyOf(x.state, x.me).edictDiscards ??= []).push(card.id);
    if (ascended && card.type === 'Leyline' && x.who !== x.me) x.loseLife(x.who, 3);
  },
});
const discardEdict = (ascended: boolean): Ability => ({
  id: 'edict',
  kind: 'edict',
  name: 'Edict',
  focus: 2,
  text: `You or a chosen enemy discards a card.${ascended ? ' If an enemy can’t, or discards a Leyline, they lose 3 life.' : ''}`,
  picks: [{ prompt: 'Choose who discards: click a Nexus Lord', min: 1, max: 1, legal: (c) => all(c.state).filter((l) => l.zone === 'nexusLord') }],
  run: (x) => {
    const who = x.chosen()[0]?.owner;
    if (!who) return;
    if (zone(x.state, who, 'hand').length > 0) {
      x.ask('discard', { who });
      return;
    }
    x.log(`${x.name(who)} has no card to discard`);
    if (ascended && who !== x.me) x.loseLife(who, 3);
  },
  steps: { discard: discardStep(ascended) },
});
/** What was discarded to his Edict this turn and is still in the enemy's Dustrealm. */
const discarded = (c: Ctx): CardInstance[] =>
  (c.state.turnUse?.[c.me]?.edictDiscards ?? [])
    .map((id) => c.state.cards[id])
    .filter((k): k is CardInstance => !!k && k.zone === 'dustrealm' && k.owner === c.enemy && k.type !== 'Leyline');

// Maerion: attackers turned back.

const turnBack: Step = {
  text: (c) => `${c.state.cards[c.cardIds[0]]?.name ?? 'The attacker'} is readied and removed from combat unless its controller pays 1 Resonance.`,
  options: (c) => [
    { label: 'Pay 1 Resonance', value: 1, off: !canPayResonance(c.state, c.who, 1) && 'Not enough Resonance' },
    { label: 'Let it be turned back', value: 0 },
  ],
  run: (x) => {
    if (!x.pay(1, x.who)) turnedBack(x);
  },
  skip: (x) => turnedBack(x),
};
function turnedBack(x: Fx) {
  const card = x.card(x.cardIds[0]);
  if (!card || card.zone !== 'field') return;
  Object.values(x.state.arrows).forEach((a) => {
    if (a.fromCardId === card.id) delete x.state.arrows[a.id];
  });
  card.exhausted = false;
  x.until(card, { note: 'Out of combat' });
  x.log(`${card.name} is readied and removed from combat`);
}
const attackersOn = (c: Ctx): CardInstance[] =>
  (c.state.turnUse?.[c.enemy]?.attacked ?? []).map((id) => c.state.cards[id]).filter((k): k is CardInstance => k?.zone === 'field');

function cheaper(x: Fx) {
  const use = tallyOf(x.state, x.me);
  use.divineLess = (use.divineLess ?? 0) + 1;
  x.log(`${x.name(x.me)}'s next divine spell this turn costs 1 less`);
}

// Drazhul, Mirexa, Fraela, and whoever returns creatures.

/** "Dragon Whelps you control have …, sacrifice this: 1 damage to an enemy creature." */
const whelpFire = (resonance: number): Ability => ({
  id: 'whelp',
  kind: 'ability',
  name: 'Sacrifice a Dragon Whelp',
  ...(resonance ? { resonance } : {}),
  text: 'Inflict 1 damage to a chosen enemy creature.',
  picks: [
    { prompt: 'Choose the Dragon Whelp to sacrifice', min: 1, max: 1, none: 'You control no Dragon Whelp', legal: (c) => creatures(c.state, c.me, 'Whelp') },
    enemyCreature('Choose an enemy creature: 1 damage'),
  ],
  payWith: (x) => void x.kill(x.card(x.picks[0]?.[0]), 'is sacrificed'),
  run: (x) => x.chosen(1).forEach((c) => x.damage(c, 1)),
});

const bloodSiphon = (text: string): Ability => ({ id: 'blood', kind: 'trigger', name: 'Combat damage with a Blood counter', text, manual: true, run: (x) => x.siphon(1) });

const movePicks: Pick[] = [
  { prompt: 'Choose a creature to take a +1/+1 counter from', min: 1, max: 1, none: 'No +1/+1 counters on your creatures', legal: (c) => creatures(c.state, c.me).filter((k) => counters(k, PLUS) > 0) },
  { prompt: 'Choose the creature to move it to', min: 1, max: 1, none: 'No other creature to move it to', legal: (c) => creatures(c.state, c.me).filter((k) => k.id !== c.picks[0]?.[0]) },
];
const moveCounters = (many: boolean): Ability => {
  const move = (x: Fx) => {
    const [from] = x.chosen(0);
    const [to] = x.chosen(1);
    if (!from || !to || from.id === to.id || !x.uncounter(from, PLUS)) return;
    // Moved, not put there: nothing that watches for counters being put on sees it.
    x.moved(to, PLUS);
    x.log(`A +1/+1 counter moves from ${from.name} to ${to.name}`);
    if (many && creatures(x.state, x.me).some((c) => counters(c, PLUS) > 0)) x.ask('more');
  };
  return {
    id: 'combat',
    kind: 'trigger',
    name: 'As you declare combat',
    text: many ? 'You may redistribute any number of +1/+1 counters among creatures you control.' : 'You may move a +1/+1 counter from one creature you control to another.',
    once: true,
    manual: true,
    may: true,
    on: (e) => !e.was.attacked?.length && !!e.use.attacked?.length,
    when: (c) => creatures(c.state, c.me).length > 1 && creatures(c.state, c.me).some((k) => counters(k, PLUS) > 0),
    picks: movePicks,
    run: move,
    steps: { more: { text: 'Move another +1/+1 counter, or finish.', may: true, picks: movePicks, run: move } },
  };
};

function returnToField(x: Fx): CardInstance[] {
  const back = (x.picks[0] ?? []).map((id) => x.card(id)).filter((c): c is CardInstance => c?.zone === 'dustrealm');
  back.forEach((c) => {
    x.enter(c);
    x.log(`${c.name} returns to the field`);
  });
  return back;
}

const frostOnPermanents = (e: Ev) => (e.by === e.me ? countersAdded(e, 'Frost', (c) => c.zone === 'field' || c.zone === 'leylineRow') : 0);

// ---------- The Lords ----------

export const LORDS: Record<string, LordDef> = {
  // Arcane

  Aelorian: {
    ascend: {
      need: 6,
      text: 'The first time each turn your Elves and Soldiers have 6 or more total attack',
      reward: 'Conjure a 2/2 Elf Captain. Draw a card.',
      once: true,
      on: (e) => ranks(e.next, e.me) >= 6,
      run: (x) => {
        x.conjure('2/2 arcane Elf Captain');
        x.draw(1);
      },
    },
    front: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 1,
          text: 'Put a +1/+1 counter on an Elf or Soldier you control.',
          picks: [mine('Choose an Elf or Soldier you control', 1, ELVES)],
          run: (x) => x.chosen().forEach((c) => x.counter(c, PLUS)),
        },
        {
          id: 'combat',
          kind: 'trigger',
          name: 'As you declare combat',
          text: 'Choose an Elf or Soldier you control: it gets “When this attacks, Learn 1” until end of turn.',
          once: true,
          manual: true,
          on: (e) => !e.was.attacked?.length && !!e.use.attacked?.length,
          picks: [mine('Choose an Elf or Soldier: when it attacks this turn, Learn 1', 1, ELVES)],
          run: (x) => {
            const [c] = x.chosen();
            if (!c) return;
            // Already attacking: it Learns now.
            if (x.state.turnUse?.[x.me]?.attacked?.includes(c.id)) x.learn(1);
            else x.until(c, { learns: true, note: 'Learns 1 on attack' });
          },
        },
        {
          id: 'learns',
          kind: 'trigger',
          name: 'When this attacks, Learn 1',
          text: 'Learn 1.',
          on: (e) => e.attacks.filter((c) => c.temp?.some((t) => t.learns)).length,
          run: (x) => void x.learn(1),
        },
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'Put a +1/+1 counter on each of up to two Elves or Soldiers you control.',
          picks: [mine('Choose up to two Elves or Soldiers you control', 2, ELVES)],
          run: (x) => x.chosen().forEach((c) => x.counter(c, PLUS)),
        },
        {
          id: 'signature',
          kind: 'signature',
          name: 'Silverdawn Maneuver',
          text: 'Remove two +1/+1 counters from among your creatures: creatures you control have Steadfast until end of turn.',
          picks: [
            {
              prompt: 'Choose the two +1/+1 counters to remove',
              min: 2,
              max: 2,
              none: 'Needs two +1/+1 counters on your creatures',
              unit: 'counter',
              each: (c) => counters(c, PLUS),
              legal: (c) => creatures(c.state, c.me).filter((k) => counters(k, PLUS) > 0),
            },
          ],
          payWith: (x) => (x.picks[0] ?? []).forEach((id) => x.uncounter(x.card(id), PLUS)),
          run: (x) => {
            x.mine().forEach((c) => x.until(c, { keyword: 'Steadfast' }));
            x.log(`Creatures ${x.name(x.me)} controls have Steadfast until end of turn`);
          },
        },
        {
          id: 'learned',
          kind: 'trigger',
          name: 'First Learn each turn',
          text: 'Choose an Elf or Soldier you control and put a +1/+1 counter on it.',
          once: true,
          manual: true,
          on: (e) => rose(e.was.learned, e.use.learned),
          picks: [mine('Choose an Elf or Soldier you control: +1/+1 counter', 1, ELVES)],
          run: (x) => x.chosen().forEach((c) => x.counter(c, PLUS)),
        },
      ],
    },
  },

  Lorian: {
    ascend: {
      need: 5,
      text: 'The first time each turn a spell or another ability causes you to Learn',
      reward: 'Gain 2 Focus.',
      once: true,
      on: (e) => rose(e.was.learned, e.use.learned),
      run: (x) => x.focus(2),
    },
    front: {
      abilities: [
        { id: 'edict', kind: 'edict', name: 'Edict', focus: 3, text: 'Draw a card.', run: (x) => x.draw(1) },
        {
          id: 'second',
          kind: 'trigger',
          name: 'Second card you draw each turn',
          text: 'Learn 1.',
          once: true,
          manual: true,
          on: (e) => rose(e.was.drawn, e.use.drawn, 2),
          run: (x) => void x.learn(1),
        },
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 4,
          text: 'Learn 1, then draw two cards.',
          run: (x) => {
            if (!x.learn(1, 'draw')) x.draw(2);
          },
          steps: { draw: { text: 'Draw two cards.', run: (x) => x.draw(2) } },
        },
        {
          id: 'ultimate',
          kind: 'ultimate',
          name: 'Brilliance',
          focus: 8,
          text: 'Look at the top ten cards of your deck. You may cast up to two non-creature cards from among them for free. Put the rest on the bottom.',
          run: (x) => x.ask('cast', { cardIds: zone(x.state, x.me, 'deck').slice(0, 10).map((c) => c.id) }),
          steps: {
            cast: {
              text: 'Cast up to two non-creature cards without paying for them. The rest go to the bottom of your deck.',
              picks: [
                {
                  prompt: 'Choose up to two non-creature cards to cast',
                  min: 0,
                  max: 2,
                  list: true,
                  show: (c) => c.cardIds.map((id) => c.state.cards[id]).filter((k) => k?.zone === 'deck'),
                  legal: (c) => c.cardIds.map((id) => c.state.cards[id]).filter((k) => k?.zone === 'deck' && !isCreature(k) && k.type !== 'Leyline'),
                },
              ],
              run: (x) => {
                const cast = (x.picks[0] ?? []).filter((id) => x.card(id)?.zone === 'deck');
                const rest = x.cardIds.filter((id) => !cast.includes(id) && x.card(id)?.zone === 'deck');
                toBottom(x, rest);
                cast.forEach((id) => x.play(x.card(id), { free: true }));
                x.log(`${x.name(x.me)} puts ${rest.length} cards on the bottom of their deck`);
              },
            },
          },
        },
        {
          id: 'learned',
          kind: 'trigger',
          name: 'First Learn each turn',
          text: 'Ready a Leyline you control.',
          once: true,
          manual: true,
          on: (e) => rose(e.was.learned, e.use.learned),
          picks: [{ prompt: 'Choose a Leyline to ready', min: 1, max: 1, none: 'All your Leylines are ready', legal: (c) => zone(c.state, c.me, 'leylineRow').filter((l) => l.exhausted) }],
          run: (x) => x.chosen().forEach((c) => x.ready(c)),
        },
      ],
    },
  },

  Seralyth: {
    ascend: {
      need: 4,
      text: 'When you put a Frost counter on a permanent',
      reward: 'Gain 2 Focus and 2 Reflection counters.',
      on: frostOnPermanents,
      run: (x) => {
        x.focus(2);
        x.counter(x.lord, 'Reflection', 2);
      },
    },
    front: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'Choose a permanent or enemy and put a Frost counter on it.',
          picks: [permanentOrEnemy('Choose a permanent, or the enemy Nexus Lord')],
          run: (x) => x.chosen().forEach((c) => x.counter(c, 'Frost')),
        },
        {
          id: 'frosted',
          kind: 'trigger',
          name: 'First Frost each turn',
          text: 'Put a Reflection counter on Seralyth, then choose a creature you control and ready it.',
          once: true,
          manual: true,
          on: (e) => frostOnPermanents(e) > 0,
          run: (x) => {
            x.counter(x.lord, 'Reflection');
            if (x.mine().some((c) => c.exhausted)) x.ask('ready');
          },
          steps: {
            ready: {
              text: 'Choose a creature you control and ready it.',
              picks: [{ prompt: 'Choose a creature to ready', min: 1, max: 1, legal: (c) => creatures(c.state, c.me).filter((k) => k.exhausted) }],
              run: (x) => x.chosen().forEach((c) => x.ready(c)),
            },
          },
        },
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 4,
          text: 'Choose up to two permanents and/or enemies and put a Frost counter on them. Then put a Reflection counter on Seralyth.',
          picks: [permanentOrEnemy('Choose up to two permanents, or the enemy Nexus Lord', 2)],
          run: (x) => {
            x.chosen().forEach((c) => x.counter(c, 'Frost'));
            x.counter(x.lord, 'Reflection');
          },
        },
        {
          id: 'ultimate',
          kind: 'ultimate',
          name: 'Shatter',
          focus: 8,
          text: 'Inflict X damage to each enemy creature, where X is 2 plus twice the number of Frost counters on permanents. Then conjure two 3/3 Reflection Constructs with Prepared.',
          run: (x) => {
            const frost = permanents(x.state).reduce((n, c) => n + counters(c, 'Frost'), 0);
            x.theirs().forEach((c) => x.damage(c, 2 + 2 * frost));
            x.conjure('3/3 arcane Reflection Construct', 2, { ready: true });
          },
        },
      ],
      startOfTurn: {
        id: 'start',
        kind: 'trigger',
        name: 'Start of turn',
        text: 'You may remove two Reflection counters from Seralyth. If you do, conjure a 3/3 Reflection Construct with Prepared.',
        when: (c) => counters(c.lord, 'Reflection') >= 2,
        options: () => [
          { label: 'Remove two: conjure a Reflection', value: 1 },
          { label: 'Don’t', value: 0 },
        ],
        run: (x) => {
          if (x.uncounter(x.lord, 'Reflection', 2) === 2) x.conjure('3/3 arcane Reflection Construct', 1, { ready: true });
        },
      },
    },
  },

  // Chaos

  Drazhul: {
    ascend: {
      need: 5,
      text: 'When a Dragon you control dies',
      reward: 'Conjure two 1/1 Dragon Whelps and put two Cinder counters on Drazhul.',
      on: (e) => e.died.filter((c) => isType(c, 'Dragon')).length,
      run: (x) => {
        x.conjure('1/1 chaotic Dragon Whelp', 2);
        x.counter(x.lord, 'Cinder', 2);
      },
    },
    front: {
      abilities: [
        { id: 'edict', kind: 'edict', name: 'Edict', focus: 2, text: 'Conjure a 1/1 Dragon Whelp with Soar.', run: (x) => void x.conjure('1/1 chaotic Dragon Whelp') },
        whelpFire(1),
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 1,
          text: 'Conjure a 1/1 Dragon Whelp with Soar and put a Cinder counter on Drazhul.',
          run: (x) => {
            x.conjure('1/1 chaotic Dragon Whelp');
            x.counter(x.lord, 'Cinder');
          },
        },
        {
          id: 'signature',
          kind: 'signature',
          name: 'Scourge Breath',
          counters: ['Cinder', 3],
          text: 'Remove three Cinder counters: choose a creature or enemy and inflict 3 damage to it.',
          picks: [creatureOrEnemy('Choose a creature, or the enemy Nexus Lord: 3 damage')],
          run: (x) => x.chosen().forEach((c) => x.damage(c, 3)),
        },
        whelpFire(0),
      ],
    },
  },

  Vekk: {
    ascend: {
      need: 4,
      text: 'The first time each turn an enemy is inflicted damage by you or a source you control',
      reward: 'Gain 2 Focus.',
      once: true,
      on: (e) => rose(e.was.dealt, e.use.dealt),
      // A life total turned down by hand: it may have been your damage.
      maybe: (e) => {
        const a = e.action;
        return (
          !!a &&
          (a.type === 'ADJUST_PLAYER_COUNTER' || a.type === 'SET_PLAYER_COUNTER') &&
          a.counter === 'health' &&
          a.targetPlayer === e.enemy &&
          e.next.players[e.enemy].health < e.prev.players[e.enemy].health
        );
      },
      question: 'The enemy lost life. Was it damage from you or a source you control?',
      run: (x) => x.focus(2),
    },
    front: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 1,
          text: 'Choose a creature and inflict 1 damage to it.',
          picks: [anyCreature('Choose a creature: 1 damage')],
          run: (x) => x.chosen().forEach((c) => x.damage(c, 1)),
        },
        {
          id: 'edict+',
          kind: 'edict',
          name: 'Edict, spending 2 more',
          focus: 3,
          text: 'Inflict 2 damage to a chosen enemy or creature instead.',
          picks: [creatureOrEnemy('Choose a creature, or the enemy Nexus Lord: 2 damage')],
          run: (x) => x.chosen().forEach((c) => x.damage(c, 2)),
        },
        coilAttack,
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 1,
          text: 'Choose a creature and inflict 2 damage to it.',
          picks: [anyCreature('Choose a creature: 2 damage')],
          run: (x) => x.chosen().forEach((c) => x.damage(c, 2)),
        },
        {
          id: 'edict+',
          kind: 'edict',
          name: 'Edict, spending 1 more',
          focus: 2,
          text: 'Inflict 3 damage to a chosen enemy or creature instead.',
          picks: [creatureOrEnemy('Choose a creature, or the enemy Nexus Lord: 3 damage')],
          run: (x) => x.chosen().forEach((c) => x.damage(c, 3)),
        },
        {
          id: 'ultimate',
          kind: 'ultimate',
          name: 'Fracture Reality',
          focus: 8,
          text: 'Destroy all non-chaotic creatures. Conjure a 1/1 Spawn for each creature destroyed this way.',
          run: (x) => {
            const gone = creatures(x.state, null).filter((c) => affinityOf(c) !== 'Chaos' && x.kill(c)).length;
            x.conjure('1/1 chaotic Spawn', gone);
          },
        },
        coilAttack,
      ],
    },
  },

  Xalith: {
    ascend: {
      need: 4,
      text: 'The first time each turn the final result of one of your dice is 3 or higher',
      reward: 'Gain 2 Focus.',
      once: true,
      on: (e) => (e.use.finals ?? []).slice(e.was.finals?.length ?? 0).some((n) => n >= 3),
      run: (x) => x.focus(2),
    },
    front: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'A chosen creature becomes a 1/1 Spawn and loses all abilities until end of turn. Then roll a d6: on a 5–6, inflict 1 damage to each enemy.',
          picks: [anyCreature('Choose a creature to become a 1/1 Spawn')],
          run: (x) => {
            spawnify(x);
            const { total } = xalithRolls(x, 1);
            if (!bent(x.state, x.me)) x.ask('bend', { n: total });
            else {
              settleDie(x, total);
              splash(5)(x, total);
            }
          },
          steps: { bend: bend(splash(5)) },
        },
        rolledByHand(false),
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 3,
          text: 'Up to two enemy creatures become 1/1 Spawns and lose all abilities until end of turn. Then roll a d6: on a 4–6, inflict 1 damage to each enemy.',
          picks: [enemyCreature('Choose up to two enemy creatures to become 1/1 Spawns', 2, 0)],
          run: (x) => {
            spawnify(x);
            const { total, first } = xalithRolls(x, 1);
            if (first) x.ask('bend', { n: total });
            else {
              settleDie(x, total);
              splash(4)(x, total);
            }
          },
          steps: { bend: bend(splash(4)) },
        },
        {
          id: 'ultimate',
          kind: 'ultimate',
          name: 'Ultimate',
          focus: 7,
          text: 'Roll 3d6. Inflict damage equal to the total plus 3, divided as you choose among enemy creatures.',
          run: (x) => {
            const { total, first } = xalithRolls(x, 3);
            if (first) x.ask('total', { n: total });
            else if (x.theirs().length) x.ask('divide', { n: total + 3 });
          },
          steps: {
            total: {
              text: (c) => `You rolled ${c.n} in all. Change one die by 1?`,
              options: (c) => [
                { label: `Make it ${c.n - 1}`, value: 1, off: c.n <= 3 && 'It can’t go lower' },
                { label: `Keep ${c.n}`, value: 0 },
                { label: `Make it ${c.n + 1}`, value: 2, off: c.n >= 18 && 'It can’t go higher' },
              ],
              run: (x) => {
                if (x.theirs().length) x.ask('divide', { n: x.n + (x.option === 1 ? -1 : 1) + 3 });
              },
              skip: (x) => {
                if (x.theirs().length) x.ask('divide', { n: x.n + 3 });
              },
            },
            divide: {
              text: (c) => `Divide ${c.n} damage among enemy creatures.`,
              picks: [{ prompt: 'Click enemy creatures to put damage on them', min: 99, max: (c) => c.n, unit: 'damage', each: (_, c) => c.n, legal: (c) => creatures(c.state, c.enemy) }],
              run: (x) => {
                const on = new Map<string, number>();
                (x.picks[0] ?? []).forEach((id) => on.set(id, (on.get(id) ?? 0) + 1));
                on.forEach((n, id) => x.damage(x.card(id), n));
              },
            },
          },
        },
        rolledByHand(true),
      ],
    },
  },

  // Corruption

  Khaz: {
    ascend: {
      need: 5,
      text: 'When a creature you control dies',
      reward: 'Put a Marrow counter on Khaz.',
      on: (e) => e.died.length,
      run: (x) => x.counter(x.lord, 'Marrow'),
    },
    front: {
      abilities: [
        { id: 'edict', kind: 'edict', name: 'Edict', focus: 1, text: 'Conjure a 1/1 Skeleton.', run: (x) => void x.conjure('1/1 corrupt Skeleton') },
        {
          id: 'died',
          kind: 'trigger',
          name: 'First non-token creatures to die each turn',
          text: 'You may pay 1 Resonance. If you do, conjure a 1/1 Skeleton.',
          once: true,
          manual: true,
          on: (e) => e.died.some((c) => c.type !== 'Token'),
          when: (c) => canPayResonance(c.state, c.me, 1),
          options: payOne('conjure a Skeleton'),
          run: (x) => {
            if (x.pay(1)) x.conjure('1/1 corrupt Skeleton');
          },
        },
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'Conjure 1/1 Skeletons: one, plus one for each Marrow counter on Khaz. Then put a Marrow counter on him.',
          run: (x) => {
            x.conjure('1/1 corrupt Skeleton', 1 + counters(x.lord, 'Marrow'));
            x.counter(x.lord, 'Marrow');
          },
        },
        {
          id: 'signature',
          kind: 'signature',
          name: 'Marrowforge',
          counters: ['Marrow', 2],
          text: 'Remove two Marrow counters: Skeletons you control get +1/+1 until end of turn.',
          run: (x) => {
            x.mine('Skeleton').forEach((c) => x.until(c, { power: 1, toughness: 1 }));
            x.log(`Skeletons ${x.name(x.me)} controls get +1/+1 until end of turn`);
          },
        },
        {
          id: 'died',
          kind: 'trigger',
          name: 'First non-token Skeletons to die each turn',
          text: 'You may pay 1 Resonance. If you do, conjure two 1/1 Skeletons.',
          once: true,
          manual: true,
          on: (e) => e.died.some((c) => c.type !== 'Token' && isType(c, 'Skeleton')),
          when: (c) => canPayResonance(c.state, c.me, 1),
          options: payOne('conjure two Skeletons'),
          run: (x) => {
            if (x.pay(1)) x.conjure('1/1 corrupt Skeleton', 2);
          },
        },
      ],
    },
  },

  Mirexa: {
    ascend: {
      need: 4,
      text: 'The first time each turn you Siphon',
      reward: 'Put a Blood counter on each creature you control.',
      once: true,
      on: (e) => rose(e.was.siphoned, e.use.siphoned),
      run: (x) => x.mine().forEach((c) => x.counter(c, 'Blood')),
    },
    front: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'Put a Blood counter on a chosen creature you control.',
          picks: [mine('Choose a creature you control: Blood counter')],
          run: (x) => x.chosen().forEach((c) => x.counter(c, 'Blood')),
        },
        bloodSiphon('Siphon 1.'),
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'Put a Blood counter on each of up to two creatures you control.',
          picks: [mine('Choose up to two creatures you control: Blood counters', 2)],
          run: (x) => x.chosen().forEach((c) => x.counter(c, 'Blood')),
        },
        bloodSiphon('Siphon 1. Bloodtithe: Focus the enemy doesn’t have, they lose in life.'),
      ],
    },
  },

  Valthorian: {
    ascend: {
      need: 4,
      text: 'The first time each turn an enemy discards a card',
      reward: 'Gain 2 Focus.',
      once: true,
      on: (e) => Object.values(e.prev.cards).some((c) => c.owner === e.enemy && c.zone === 'hand' && e.next.cards[c.id]?.zone === 'dustrealm'),
      run: (x) => x.focus(2),
    },
    front: {
      abilities: [discardEdict(false)],
      startOfTurn: {
        id: 'start',
        kind: 'trigger',
        name: 'Start of turn',
        text: 'If the enemy has 4 or more cards in hand, they lose 1 life.',
        run: (x) => {
          const n = zone(x.state, x.enemy, 'hand').length;
          if (n >= 4) x.loseLife(x.enemy, 1);
          else x.log(`${x.name(x.enemy)} has ${n} card${n === 1 ? '' : 's'} in hand: no life lost`);
        },
      },
    },
    back: {
      abilities: [
        discardEdict(true),
        {
          id: 'ultimate',
          kind: 'ultimate',
          name: 'Dark Oath',
          focus: 7,
          text: 'Gain control of up to three enemy creatures until end of turn. Ready them. They gain Rush until end of turn.',
          picks: [enemyCreature('Choose up to three enemy creatures', 3)],
          run: (x) => x.chosen().forEach((c) => x.steal(c)),
        },
        {
          id: 'plunder',
          kind: 'ability',
          name: 'Play a discarded card',
          text: 'Once each turn, you may play a non-Leyline card discarded to Valthorian’s Edict this turn from the enemy’s Dustrealm, with any Resonance.',
          once: true,
          picks: [
            {
              prompt: 'Choose a card to play',
              min: 1,
              max: 1,
              list: true,
              none: 'Nothing the enemy discarded to his Edict this turn that you can pay for',
              show: discarded,
              legal: (c) => discarded(c).filter((k) => canPayResonance(c.state, c.me, k.cost ?? 0)),
            },
          ],
          run: (x) => x.play(x.card(x.picks[0]?.[0])),
        },
      ],
    },
  },

  // Divinity

  Curasais: {
    ascend: {
      need: 7,
      text: 'When a Knight enters the field under your control',
      reward: 'Put an Inspire counter on Curasais.',
      on: (e) => e.entered.filter((c) => isType(c, 'Knight')).length,
      run: (x) => x.counter(x.lord, 'Inspire'),
    },
    front: {
      abilities: [
        { id: 'edict', kind: 'edict', name: 'Edict', focus: 1, text: 'Conjure a 1/1 Knight with Steadfast.', run: (x) => void x.conjure('1/1 divine Knight') },
        {
          id: 'knighted',
          kind: 'trigger',
          name: 'First Knight each turn',
          text: 'Choose a creature you control: it gets +1/+1 until end of turn.',
          once: true,
          manual: true,
          on: (e) => e.entered.some((c) => isType(c, 'Knight')),
          picks: [mine('Choose a creature you control: +1/+1 until end of turn')],
          run: (x) =>
            x.chosen().forEach((c) => {
              x.until(c, { power: 1, toughness: 1 });
              x.log(`${c.name} gets +1/+1 until end of turn`);
            }),
        },
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'Conjure a 1/1 Knight with Steadfast. Put an Inspire counter on Curasais.',
          run: (x) => {
            x.conjure('1/1 divine Knight');
            x.counter(x.lord, 'Inspire');
          },
        },
        {
          id: 'signature',
          kind: 'signature',
          name: 'Inspired Stand',
          counters: ['Inspire', 3],
          text: 'Remove three Inspire counters: creatures you control can’t be destroyed this turn.',
          run: (x) => {
            tallyOf(x.state, x.me).unbreakable = true;
            x.mine().forEach((c) => x.until(c, { note: 'Can’t be destroyed' }));
            x.log(`Creatures ${x.name(x.me)} controls can't be destroyed this turn`);
          },
        },
      ],
      startOfTurn: {
        id: 'start',
        kind: 'trigger',
        name: 'Start of turn',
        text: 'Choose a Knight you control and put a +1/+1 counter on it for each Inspire counter on Curasais.',
        when: (c) => counters(c.lord, 'Inspire') > 0,
        picks: [mine('Choose a Knight you control', 1, ['Knight'])],
        run: (x) => x.chosen().forEach((c) => x.counter(c, PLUS, counters(x.lord, 'Inspire'))),
      },
    },
  },

  Maerion: {
    ascend: {
      need: 4,
      text: 'The first time each turn you cast a non-creature divine spell',
      reward: 'Gain 2 Focus.',
      once: true,
      on: (e) => {
        const a = e.action;
        if (!a || (a.type !== 'MOVE_CARD' && a.type !== 'ATTACH_CARD')) return false;
        const was = e.prev.cards[a.cardId];
        const now = e.next.cards[a.cardId];
        if (!was || !now || was.owner !== e.me || was.zone !== 'hand' || (now.zone !== 'field' && now.zone !== 'chants')) return false;
        return was.affinity === 'Divinity' && !isCreature(was) && was.type !== 'Leyline';
      },
      run: (x) => x.focus(2),
    },
    front: {
      abilities: [
        { id: 'edict', kind: 'edict', name: 'Edict', focus: 1, text: 'The next divine spell you cast this turn costs 1 Resonance less.', run: cheaper },
        {
          id: 'attacked',
          kind: 'trigger',
          name: 'First attack on you each turn',
          text: 'Choose an attacker. Ready it and remove it from combat unless its controller pays 1 Resonance.',
          once: true,
          manual: true,
          on: (e) => e.enemyAttacks.length > 0,
          picks: [{ prompt: 'Once they’ve declared their attackers, choose one to turn back', min: 1, max: 1, none: 'Nothing has attacked you this turn', wait: true, legal: attackersOn }],
          run: (x) => x.chosen().forEach((c) => x.ask('pay', { who: x.enemy, cardIds: [c.id] })),
          steps: { pay: turnBack },
        },
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 3,
          text: 'The next divine spell you cast this turn costs 1 Resonance less. Draw a card.',
          run: (x) => {
            cheaper(x);
            x.draw(1);
          },
        },
        {
          id: 'ultimate',
          kind: 'ultimate',
          name: 'Judgement',
          focus: 7,
          text: 'Banish all creatures from the field and from all Dustrealms.',
          run: (x) => {
            const gone = [...creatures(x.state, null), ...all(x.state).filter((c) => c.zone === 'dustrealm' && isCreature(c))];
            gone.forEach((c) => x.banish(c));
            x.log(`All creatures are banished from the field and the Dustrealms (${gone.length})`);
          },
        },
        {
          id: 'attacked',
          kind: 'trigger',
          name: 'When a creature attacks you',
          text: 'It is readied and removed from combat unless its controller pays 1 Resonance.',
          on: (e) => e.enemyAttacks.length > 0,
          carry: (e) => ({ cardIds: e.enemyAttacks.map((c) => c.id) }),
          run: (x) => x.cardIds.forEach((id) => x.ask('pay', { who: x.enemy, cardIds: [id] })),
          steps: { pay: turnBack },
        },
      ],
    },
  },

  Seris: {
    ascend: {
      need: 4,
      text: 'The first time each turn you have gained 2 or more life',
      reward: 'Gain 2 Focus.',
      once: true,
      on: (e) => rose(e.was.healed, e.use.healed, 2),
      run: (x) => x.focus(2),
    },
    front: {
      abilities: [
        { id: 'edict', kind: 'edict', name: 'Edict', focus: 2, text: 'Gain 2 life.', run: (x) => x.gainLife(2) },
        {
          id: 'healed',
          kind: 'trigger',
          name: 'First life you gain each turn',
          text: 'Choose a creature and put a Ward counter on it.',
          once: true,
          manual: true,
          on: (e) => rose(e.was.healed, e.use.healed),
          picks: [anyCreature('Choose a creature: Ward counter')],
          run: (x) => x.chosen().forEach((c) => x.counter(c, 'Ward')),
        },
      ],
    },
    back: {
      abilities: [
        { id: 'edict', kind: 'edict', name: 'Edict', focus: 2, text: 'Gain 3 life.', run: (x) => x.gainLife(3) },
        {
          id: 'ultimate',
          kind: 'ultimate',
          name: 'Divine Call',
          focus: 7,
          text: 'Return up to two creatures from your Dustrealm to the field.',
          picks: [{ prompt: 'Choose up to two creatures to return', min: 1, max: 2, list: true, none: 'No creatures in your Dustrealm', legal: (c) => zone(c.state, c.me, 'dustrealm').filter(isCreature) }],
          run: (x) => void returnToField(x),
        },
      ],
    },
  },

  // Primal

  Elowen: {
    ascend: {
      text: 'When you control six or more Plants',
      reward: 'Ready all Plants you control.',
      met: (state, me) => creatures(state, me, 'Plant').length >= 6,
      run: (x) => {
        x.mine('Plant').forEach((c) => x.ready(c, true));
        x.log(`${x.name(x.me)}'s Plants ready`);
      },
    },
    front: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'Plants you control can exhaust to Channel 1 Resonance until end of turn.',
          run: (x) => x.log(`${x.name(x.me)}'s Plants can exhaust to Channel 1 until end of turn`),
        },
      ],
      endOfTurn: (x) => {
        if (x.state.turnUse?.[x.me]?.summoned) x.conjure('0/1 primal Plant');
      },
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 4,
          text: 'Return a chosen creature with cost 4 or less from your Dustrealm to the field. It’s a Plant in addition to its other types.',
          picks: [
            {
              prompt: 'Choose a creature with cost 4 or less',
              min: 1,
              max: 1,
              list: true,
              none: 'No creature with cost 4 or less in your Dustrealm',
              legal: (c) => zone(c.state, c.me, 'dustrealm').filter((k) => isCreature(k) && (k.cost ?? 0) <= 4),
            },
          ],
          run: (x) => returnToField(x).forEach((c) => (c.types = ['Plant'])),
        },
        {
          id: 'signature',
          kind: 'signature',
          name: 'Evolution',
          text: 'Sacrifice one or more Plants you control: conjure an X/X Treant, where X is how many you sacrificed.',
          picks: [mine('Choose the Plants to sacrifice', 99, ['Plant'])],
          payWith: (x) => (x.picks[0] ?? []).forEach((id) => x.kill(x.card(id), 'is sacrificed')),
          run: (x) => void x.conjure('X/X primal Treant', 1, { size: x.picks[0]?.length ?? 0 }),
        },
      ],
    },
  },

  Fraela: {
    ascend: {
      need: 4,
      text: 'The first time each turn you put a +1/+1 counter on a creature you control',
      reward: 'Put a +1/+1 counter on each creature you control.',
      once: true,
      on: (e) => e.by === e.me && countersAdded(e, PLUS, (c) => c.zone === 'field' && c.owner === e.me && isCreature(c)) > 0,
      run: (x) => x.mine().forEach((c) => x.counter(c, PLUS)),
    },
    front: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 1,
          text: 'Put a +1/+1 counter on a creature you control.',
          picks: [mine('Choose a creature you control: +1/+1 counter')],
          run: (x) => x.chosen().forEach((c) => x.counter(c, PLUS)),
        },
        moveCounters(false),
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 1,
          text: 'Put a +1/+1 counter on each of up to two creatures you control.',
          picks: [mine('Choose up to two creatures you control: +1/+1 counters', 2)],
          run: (x) => x.chosen().forEach((c) => x.counter(c, PLUS)),
        },
        {
          id: 'harmonize',
          kind: 'trigger',
          name: 'Harmonize',
          text: 'When a creature you control with +1/+1 counters dies, you may move those counters, minus one, to another creature you control.',
          on: (e) => e.died.some((c) => counters(c, PLUS) > 1) && creatures(e.next, e.me).length > 0,
          // What died, and how many counters each had.
          carry: (e) => {
            const had = e.died.filter((c) => counters(c, PLUS) > 1);
            return { cardIds: had.map((c) => c.id), picks: [had.map((c) => String(counters(c, PLUS)))] };
          },
          run: (x) => x.cardIds.forEach((id, i) => x.ask('move', { n: Number(x.picks[0][i]) - 1, cardIds: [id] })),
          steps: {
            move: {
              text: (c) => `Move ${c.n} +1/+1 counter${c.n === 1 ? '' : 's'} from the creature that died to another you control?`,
              may: true,
              picks: [mine('Choose a creature to take the counters')],
              run: (x) =>
                x.chosen().forEach((c) => {
                  x.moved(c, PLUS, x.n);
                  x.log(`Harmonize: ${x.n} +1/+1 counter${x.n === 1 ? ' moves' : 's move'} to ${c.name}`);
                }),
            },
          },
        },
        moveCounters(true),
      ],
    },
  },

  Ragnar: {
    ascend: {
      text: 'When your Leadership is 4 or greater and you control four or more creatures',
      reward: 'Ready your Ursari and put two Fury counters on Ragnar.',
      met: (state, me) => creatures(state, me).length >= 4 && playerStat(state, me, 'leadership') >= 4,
      run: (x) => {
        x.mine('Ursari').forEach((c) => x.ready(c, true));
        x.log(`${x.name(x.me)}'s Ursari ready`);
        x.counter(x.lord, 'Fury', 2);
      },
    },
    front: {
      abilities: [
        { id: 'edict', kind: 'edict', name: 'Edict', focus: 2, text: 'Conjure a 2/2 Ursari Warrior.', run: (x) => void x.conjure('2/2 primal Ursari Warrior') },
        {
          id: 'attack',
          kind: 'trigger',
          name: 'When you attack with an Ursari',
          text: 'Choose an Ursari you control: it gets +1/+0 until end of turn.',
          once: true,
          manual: true,
          on: (e) => e.attacks.some((c) => isType(c, 'Ursari')),
          picks: [mine('Choose an Ursari you control: +1/+0 until end of turn', 1, ['Ursari'])],
          run: (x) =>
            x.chosen().forEach((c) => {
              x.until(c, { power: 1 });
              x.log(`${c.name} gets +1/+0 until end of turn`);
            }),
        },
      ],
    },
    back: {
      abilities: [
        {
          id: 'edict',
          kind: 'edict',
          name: 'Edict',
          focus: 2,
          text: 'Conjure a 2/2 Ursari Warrior with a +1/+1 counter on it.',
          run: (x) => void x.conjure('2/2 primal Ursari Warrior', 1, { counters: { [PLUS]: 1 } }),
        },
        {
          id: 'signature',
          kind: 'signature',
          name: 'Highfang Howl',
          counters: ['Fury', 3],
          text: 'Remove three Fury counters: Ursari you control enter ready and gain Rush until end of turn.',
          run: (x) => {
            tallyOf(x.state, x.me).ursariRush = true;
            x.mine('Ursari').forEach((c) => x.until(c, { keyword: 'Rush' }));
            x.log(`Ursari ${x.name(x.me)} controls enter ready and gain Rush until end of turn`);
          },
        },
        {
          id: 'attack',
          kind: 'trigger',
          name: 'When you attack with an Ursari',
          text: 'Put a Fury counter on Ragnar. Attacking Ursari you control get +1/+0 until end of turn.',
          on: (e) => e.attacks.some((c) => isType(c, 'Ursari')),
          carry: (e) => ({ cardIds: e.attacks.filter((c) => isType(c, 'Ursari')).map((c) => c.id) }),
          run: (x) => {
            // One Fury for the attack, however many Ursari are in it.
            const once = (tallyOf(x.state, x.me).once ??= []);
            if (!once.includes('Ragnar:fury')) {
              once.push('Ragnar:fury');
              x.counter(x.lord, 'Fury');
            }
            x.cardIds.forEach((id) => {
              const c = x.card(id);
              if (c?.zone !== 'field') return;
              x.until(c, { power: 1 });
              x.log(`${c.name} gets +1/+0 until end of turn`);
            });
          },
        },
      ],
    },
  },
};
