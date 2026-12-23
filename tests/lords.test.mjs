// The designer's rulings on single cards, each played out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { E } from './player.mjs';

console.error = () => {};

/** Fraela in her Action, with two creatures ready to attack and a +1/+1 counter on the first. */
function fraela() {
  const lord = E.getNexusLordTemplates('Primal').find((l) => l.name.startsWith('Fraela'));
  const cards = [...Array(40).fill(E.getSpellPool('Primal').find((c) => c.type === 'Creature' && !c.rulesText)), ...Array(20).fill(E.getLeylinePool('Primal')[0])].map(
    (c) => c ?? E.getLeylinePool('Primal')[0],
  );
  const deck = { affinity: 'x', nexusLordName: 'x', entries: [] };
  const base = E.startMatch(E.buildInitialStateFromCardLists({ p1Name: 'A', p2Name: 'B', p1LordTemplate: lord, p1Cards: cards, p2LordTemplate: lord, p2Cards: cards, seed: 1 }), { p1: deck, p2: deck });
  const s = structuredClone(base);
  s.match.first = 'p1';
  s.initiative = s.actionHolder = 'p1';
  delete s.leylineStep;
  delete s.turnTriggers;
  for (const p of ['p1', 'p2']) Object.assign(s.players[p], { mulligan: 'done', focus: 3 });
  Object.values(s.cards)
    .filter((c) => c.owner === 'p1' && c.zone === 'deck')
    .slice(0, 2)
    .forEach((c, i) => Object.assign(c, { zone: 'field', zoneIndex: i, type: 'Creature', name: `Creature ${i}`, rulesText: '', power: 2, toughness: 2, arrivedTurn: 0, exhausted: false, faceDown: false, counters: i ? {} : { '+1/+1': 1 } }));
  const find = (st, f) => Object.values(st.cards).filter((c) => c.owner === 'p1').find(f);
  const [from, to] = [0, 1].map((i) => find(s, (c) => c.name === `Creature ${i}`).id);
  let n = 0;
  const board = {
    s,
    from,
    to,
    lord: find(s, (c) => c.zone === 'nexusLord').id,
    do: (move) => (board.s = E.reduce(board.s, { player: 'p1', ...move, id: `m${n}`, timestamp: n++ })),
    /** Everything waiting, let through; `choose` answers Fraela's choices. */
    settle(choose) {
      for (let i = 0; i < 20 && board.s.pending?.length; i++) {
        const { item } = E.pendingView(board.s);
        if (item.stage === 'answer') board.do({ type: 'ANSWER_ABILITY', item: item.id, answer: 'ok', player: item.who });
        else board.do({ type: 'CHOOSE', item: item.id, player: item.who, ...choose });
      }
    },
    ascension: () => board.s.cards[board.lord].counters.Ascension ?? 0,
    grown: () => [from, to].map((id) => board.s.cards[id].counters['+1/+1'] ?? 0),
  };
  return board;
}
const attack = (b) => b.do({ type: 'DECLARE_ATTACKERS', attacks: [{ cardId: b.from }] });

test('Fraela: moving a +1/+1 counter as she attacks counts for her Ascension', () => {
  const b = fraela();
  attack(b);
  b.settle({ picks: [[b.from], [b.to]] });
  assert.deepEqual(b.grown(), [0, 1]);
  assert.equal(b.ascension(), 1);
});

test('Fraela: only the first time each turn, whether moved or put there', () => {
  const b = fraela();
  b.do({ type: 'LORD_ABILITY', cardId: b.lord, ability: 'front.edict', picks: [[b.from]] });
  b.settle({});
  assert.equal(b.ascension(), 1);
  b.s = { ...b.s, actionHolder: 'p1' };
  attack(b);
  b.settle({ picks: [[b.from], [b.to]] });
  assert.deepEqual(b.grown(), [1, 1]);
  assert.equal(b.ascension(), 1);
});

test('Fraela: attacking without moving one doesn’t count', () => {
  const b = fraela();
  attack(b);
  b.settle({});
  assert.deepEqual(b.grown(), [1, 0]);
  assert.equal(b.ascension(), 0);
});

/** Ixil on the field beside an Anarchy Elemental ready to attack, a Mutate counter on the enemy's first creature. */
function ixil() {
  const b = fraela();
  const s = b.s;
  const MUTATE = '-1/-1 Mutate';
  const chaos = (name) => E.getSpellPool('Chaos').find((c) => c.name === name);
  const put = (id, name) => {
    const { name: called, type, secondaryTypes, affinity, cost, power, toughness, rulesText } = chaos(name);
    Object.assign(s.cards[id], { name: called, type, secondaryTypes, affinity, cost, power, toughness, rulesText, counters: {} });
  };
  put(b.from, 'Anarchy Elemental');
  put(b.to, 'Ixil, Flesh Artisan');
  const enemies = Object.values(s.cards).filter((c) => c.owner === 'p2' && c.zone === 'deck').slice(0, 2);
  enemies.forEach((c, i) => Object.assign(c, { zone: 'field', zoneIndex: i, type: 'Creature', name: `Enemy ${i}`, rulesText: '', power: 2, toughness: 5, arrivedTurn: 0, exhausted: false, faceDown: false, counters: i ? {} : { [MUTATE]: 2 } }));
  const hand = () => Object.values(b.s.cards).filter((c) => c.owner === 'p1' && c.zone === 'hand').length;
  const had = hand();
  return { b, enemies: enemies.map((c) => c.id), drew: () => hand() - had, mutated: () => enemies.map((c) => b.s.cards[c.id].counters[MUTATE] ?? 0) };
}

/** Plays out the attack. `answer(view)` gives the choice for each thing asked. */
function playOut(b, answer) {
  attack(b);
  for (let i = 0; i < 30 && b.s.pending?.length; i++) {
    const view = E.pendingView(b.s);
    const { item } = view;
    if (item.stage === 'answer') b.do({ type: 'ANSWER_ABILITY', item: item.id, answer: 'ok', player: item.who });
    else b.do({ type: 'CHOOSE', item: item.id, player: item.who, ...answer(view) });
  }
  assert.ok(!b.s.pending?.length);
}

test('Ixil: a Mutate counter moved onto a creature counts as mutating it', () => {
  const { b, enemies, drew, mutated } = ixil();
  const order = [...enemies];
  playOut(b, (view) => (view.picks.length ? { picks: [[order.shift()]] } : { option: 1 }));
  assert.deepEqual(mutated(), [1, 1]);
  assert.equal(drew(), 1);
});
