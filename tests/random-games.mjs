// Two players' browsers and a server between them, playing random games: moves
// overlap, arrive late, arrive twice and come back in a different order than
// they were made. Both boards have to end up the same, and no move the game
// itself offered may trip the rules or be taken for a broken one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { E, bot, game, jsonb, rngf } from './player.mjs';

const GAMES = Number(process.env.GAMES ?? 10);
const STEPS = 700;

const skipped = [];
console.error = () => {};
E.setReportSink((where, error) => skipped.push(`${where}: ${error?.message}`));

function playGame(seed, manual) {
  const r = rngf(seed * 7919);
  const base = game(seed);
  const server = [];
  const seats = ['p1', 'p2'].map((p) => ({ p, sure: base, board: base, unsent: [], pending: [], got: 0, seen: new Set() }));
  let id = 0;
  let twice = 0;
  const receive = (c, n) => {
    while (n-- > 0 && c.got < server.length) {
      const a = server[c.got++];
      if (c.seen.has(a.id)) continue;
      c.seen.add(a.id);
      c.sure = E.reduceLog(c.sure, [a]);
      c.pending = c.pending.filter((x) => x.id !== a.id);
      c.board = E.reduceLog(c.sure, c.pending);
    }
  };
  const act = (c, move) => {
    const a = { ...move, player: c.p, id: `s${seed}a${id++}`, timestamp: 1000 + id };
    c.board = E.reduceLog(c.board, [a]);
    c.pending.push(a);
    c.unsent.push(a);
  };
  for (let i = 0; i < STEPS; i++) {
    const c = seats[r() < 0.5 ? 0 : 1];
    const k = r();
    if (k < 0.45) {
      const move = bot(c.board, c.p, r, manual);
      if (move) {
        act(c, move);
        if (r() < 0.08 && ++twice) act(c, move); // a double click
      }
    } else if (k < 0.7) {
      while (c.unsent.length && r() < 0.8) {
        const a = jsonb(c.unsent.shift());
        server.push(a);
        if (r() < 0.05) server.push(a); // a retried send
      }
    } else receive(c, 1 + Math.floor(r() * 3));
  }
  seats.forEach((c) => server.push(...c.unsent.splice(0).map(jsonb)));
  seats.forEach((c) => receive(c, Infinity));
  const once = [...new Map(server.map((a) => [a.id, a])).values()];
  return { moves: once.length, twice, sums: [seats[0].sure, seats[1].sure, seats[0].board, E.reduceLog(base, once)].map(E.stateChecksum) };
}

/** `manual`: how often a card is moved by hand instead. */
export function randomGames(name, from, manual) {
  test(`${GAMES} random games ${name}: both boards agree, nothing skipped`, () => {
    let moves = 0;
    for (let seed = from; seed < from + GAMES; seed++) {
      const g = playGame(seed, manual);
      moves += g.moves;
      assert.equal(new Set(g.sums).size, 1, `seed ${seed}: the boards differ (${g.sums.join(' ')})`);
    }
    assert.deepEqual(skipped, []);
    assert.ok(moves > GAMES * 40, `only ${moves} moves were made`);
  });
}
