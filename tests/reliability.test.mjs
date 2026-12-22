// What keeps a match going when something goes wrong.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { E, bot, game, rngf } from './player.mjs';

console.error = () => {};
const reports = [];
E.setReportSink((where) => reports.push(where));

/** A game part-way through, and the moves that got it there. */
function midGame(seed, rounds) {
  const base = game(seed);
  const r = rngf(seed);
  const log = [];
  let s = base;
  for (let i = 0; i < rounds; i++)
    for (const p of ['p1', 'p2']) {
      const m = bot(s, p, r);
      if (!m) continue;
      const a = { ...m, player: p, id: `m${log.length}`, timestamp: log.length };
      s = E.reduceLog(s, [a]);
      log.push(a);
    }
  return { base, log, s };
}
const mid = midGame(3, 60);
const rows = (log, from = 1) => log.map((action, i) => ({ seq: from + i, action }));
const store = () => E.useGameStore.getState();
let sent;
beforeEach(() => {
  sent = [];
  store().startGameFromState(mid.base, true);
  store().setRemoteSink((a) => sent.push(a));
});

test('a broken move is skipped, and the match goes on', () => {
  const card = Object.keys(mid.s.cards)[0];
  const broken = [
    { type: 'ADJUST_PLAYER_COUNTER', targetPlayer: 'nobody', counter: 'health', delta: 1 },
    { type: 'ADJUST_PLAYER_COUNTER', targetPlayer: 'p2', counter: '__proto__', delta: 1 },
    { type: 'MULLIGAN' },
    { type: 'MOVE_CARD', cardId: card, toZone: 'nowhere', toOwner: 'p1' },
    { type: 'MOVE_CARD', cardId: card, toZone: 'field', toOwner: 'nobody' },
    { type: 'MOVE_CARD', cardId: 'constructor', toZone: 'field', toOwner: 'p1' },
    { type: 'TAP_CARD', cardId: '__proto__', exhausted: true },
    { type: 'CREATE_TOKEN', targetPlayer: 'p1', name: 'x', cardType: 'Token', zone: 'field', rulesText: 5 },
    { type: 'CREATE_TOKEN', targetPlayer: 'p1', name: 'x', cardType: 'Token', zone: 'field', rulesText: '('.repeat(20000) },
    { type: 'DECLARE_ATTACKERS' },
    { type: 'SHUFFLE_DECK', targetPlayer: 'p1', keepTop: 5 },
    { type: 'LORD_ABILITY', cardId: card },
    { type: 'CHOOSE', item: 'x', picks: 'x' },
    { type: 'SET_TURN', turn: 'soon' },
    { type: 'CHAT', text: { a: 1 } },
    { type: 'CHAT', text: 'x'.repeat(5e6) },
    { type: 'SUBMIT_DECK' },
    { type: 'SUBMIT_DECK', deck: { entries: null } },
    { type: 'NOT_A_MOVE' },
    { type: 'constructor' },
    {},
  ];
  broken.forEach((b, i) => {
    const after = E.reduceLog(mid.s, [{ id: `bad${i}`, timestamp: 1, player: 'p1', ...b }]);
    assert.equal(after, mid.s, `${JSON.stringify(b).slice(0, 80)} changed the board`);
  });
  for (const junk of [null, 'x', 5, []]) assert.equal(E.reduceLog(mid.s, [junk]), mid.s);
  assert.equal(E.reduceLog(mid.s, [{ id: 'c', timestamp: 1, player: 'p1', type: 'CHAT', text: 'hi' }]).log.at(-1).message.includes('hi'), true);
  assert.ok(reports.length >= broken.length, 'each is reported');
});

test('a broken move in the record: refreshing still brings the whole match back', () => {
  const log = [...mid.log];
  log.splice(20, 0, { id: 'bad', timestamp: 1, player: 'p1', type: 'ADJUST_PLAYER_COUNTER', targetPlayer: 'x', counter: 'health', delta: 1 });
  store().applyConfirmedRows(rows(log));
  assert.equal(E.stateChecksum(store().state), E.stateChecksum(mid.s));
});

test('my move coming back from the server leaves the board exactly as it is', () => {
  store().applyConfirmedRows(rows(mid.log));
  store().dispatch({ type: 'CHAT', player: 'p1', text: 'one' });
  store().dispatch({ type: 'CHAT', player: 'p1', text: 'two' });
  const shown = store().state;
  store().applyConfirmedRows([{ seq: 900, action: sent[0] }]);
  assert.equal(store().state, shown);
  store().applyConfirmedRows([{ seq: 901, action: sent[1] }]);
  assert.equal(store().state, shown);
  assert.equal(E.stateChecksum(store().confirmedState), E.stateChecksum(shown));
});

test('the other player gets in first: the server’s order wins', () => {
  store().applyConfirmedRows(rows(mid.log));
  store().dispatch({ type: 'CHAT', player: 'p1', text: 'mine' });
  const theirs = { id: 't', timestamp: 1, player: 'p2', type: 'CHAT', text: 'theirs' };
  store().applyConfirmedRows([{ seq: 900, action: theirs }]);
  store().applyConfirmedRows([{ seq: 901, action: sent[0] }]);
  assert.equal(E.stateChecksum(store().state), E.stateChecksum(E.reduceLog(mid.s, [theirs, sent[0]])));
});

test('a move is sent even when showing it fails, and one that does nothing isn’t', () => {
  store().applyConfirmedRows(rows(mid.log));
  const stop = E.useGameStore.subscribe(() => {
    throw new Error('a drawing went wrong');
  });
  assert.throws(() => store().dispatch({ type: 'CHAT', player: 'p1', text: 'hi' }));
  stop();
  assert.equal(sent.length, 1);
  store().dispatch({ type: 'TAKE_BACK', player: 'p1', item: 'gone' });
  assert.equal(sent.length, 1);
});

test('moves are shown happening online, but not catching up', () => {
  const seen = [];
  const stop = E.useGameStore.subscribe((st, prev) => st.state !== prev.state && seen.push(E.movedForward(st, prev)));
  store().applyConfirmedRows(rows(mid.log.slice(0, 40)));
  store().applyConfirmedRows(rows(mid.log.slice(40, 41), 41));
  store().dispatch({ type: 'CHAT', player: 'p1', text: 'hi' });
  store().dropPending([sent[0].id]);
  store().startGameFromState(mid.base, true);
  stop();
  assert.deepEqual(seen, [false, true, true, false, false]);
});

test('claiming the win from a player who left', () => {
  const claim = (s, player) => E.reduceLog(s, [{ id: `c${player}`, timestamp: 1, player, type: 'CLAIM_WIN' }]);
  const won = claim(mid.s, 'p1');
  assert.equal(E.matchWinner(won.match), 'p1');
  assert.equal(E.gameDecided(won.match), true);
  assert.equal(E.sideboarding(won.match), false);
  assert.equal(claim(won, 'p2'), won, 'the first claim stands');
  // Between games, waiting on a deck that isn't coming.
  const between = E.reduceLog(mid.s, [{ id: 'q', timestamp: 1, player: 'p1', type: 'CONCEDE' }]);
  assert.equal(E.sideboarding(between.match), true);
  const after = claim(between, 'p1');
  assert.equal(E.matchWinner(after.match), 'p1');
  assert.deepEqual(after.match.winners, ['p2'], 'the finished game keeps its winner');
  // Never against an empty seat.
  const { online: _, ...practice } = mid.s;
  assert.equal(claim(practice, 'p1'), practice);
});

test('versions: the same rules match, others don’t', () => {
  assert.equal(E.sameRules(E.myRules()), true);
  assert.equal(E.sameRules({ ...E.myRules(), cards: 'other' }), false);
  assert.equal(E.sameRules({ protocol: E.ENGINE_PROTOCOL }), false);
  assert.equal(E.sameRules(undefined), false);
});
