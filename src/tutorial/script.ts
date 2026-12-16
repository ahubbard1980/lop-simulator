import { getTokenPool } from '../data/cardPools';
import { tokenAction } from '../engine/cardEffects';
import type { PlayerId } from '../engine/types';
import { C } from './decks';
import type { LineId } from './lines';
import { sounds } from './sounds';
import { area, attacking, blocking, card, choosing, playing, usingEdict, type Director, type Want } from './director';

// The guided game, played to the Comprehensive Rules 2.3. Five turns; the
// decks are stacked (decks.ts) so it always goes like this:
//
//  T1 (your Initiative)   Dawnsong Acolyte. Khaz Concentrates.
//  T2 (Khaz's)            Khaz's Edict makes a Skeleton. Knight of the Final
//                         Light sets off the Acolyte and Curasais: a 3/3
//                         attacks, Khaz 20 → 17. Khaz plays Bonefield
//                         Watcher, which mills 2.
//  T3 (yours)             Shardling Skitterer (Rush), but the attack waits.
//                         Khaz plays Hollow Shade (Prepared). Your Edict,
//                         +1/+1 on the Acolyte, and three attack: the Shade
//                         and the Watcher both block the Skitterer. It dies
//                         and takes the Shade with it; 17 → 13. Khaz puts
//                         Tempting Fragment on the Skeleton, the one
//                         creature that didn't block, and it hits back:
//                         you 20 → 17.
//  T4 (Khaz's)            The Fragment costs Khaz 2, 13 → 11. Oathbound
//                         Skirmisher and everyone else attack. Intervene
//                         with Holy Fire, block the Watcher (Khaz pays 1 to
//                         raise a Skeleton from it), let one through,
//                         you 17 → 14. Two hit back, 11 → 9. Your spare
//                         Leyline Concentrates.
//  T5 (yours)             The Fragment again, 9 → 7. You pass twice: Khaz
//                         casts Flesh for Favor, 7 → 5, then attacks with
//                         everything, you 14 → 7 (your board could only
//                         deal 4 at that point). Edict, a second Knight of
//                         the Final Light, then For Lumoria! makes seven
//                         Knights and Curasais Ascends. Acolyte 3 + Knight 2
//                         + token 1 = 6, with nothing left to block.

const PASS = area('p1', '.pass-action-btn');
const FIELD = area('p1', '.field-zone');
const ROW = area('p1', '.leyline-row-zone');
const myFocus = area('p1', '.counter-focus');
const myLife = area('p1', '.counter-health');
const khazFocus = area('p2', '.counter-focus');
const khazLife = area('p2', '.counter-health');

const tokenNamed = (name: string, affinity: string) => getTokenPool().find((t) => t.name === name && t.affinity === affinity)!;

export async function playTutorial(d: Director): Promise<void> {
  const knightToken = tokenNamed('Knight', 'Divinity');
  const skeletonToken = tokenNamed('Skeleton', 'Corruption');
  /** Creatures with +1/+1 until end of turn. */
  let boosted: string[] = [];

  const leylines = (p: PlayerId, zone: 'hand' | 'leylineRow') => d.cards((c) => c.owner === p && c.zone === zone && c.type === 'Leyline');
  const newest = (p: PlayerId, name: string) => d.cards((c) => c.owner === p && c.zone === 'field' && c.name === name).at(-1)!.id;

  // ---------- What the player is asked to do ----------
  const passing = (): Want => ({ lit: [PASS], match: (a) => a.type === 'PASS_ACTION' });

  const askLeyline = (line: LineId, title?: string) => {
    const hand = leylines('p1', 'hand').map((c) => c.id);
    return d.ask(line, playing(d, hand, 'leylineRow', [...hand.map(card), ROW]), {
      title,
      hint: { kind: 'drag', from: card(hand[0]), to: ROW },
    });
  };
  const askCast = (id: string, line: LineId, o: { title?: string; chant?: boolean } = {}) =>
    d.ask(line, playing(d, [id], o.chant ? 'chants' : 'field', [card(id), FIELD]), {
      title: o.title,
      hint: { kind: 'drag', from: card(id), to: FIELD },
    });

  // ---------- Bookkeeping ----------
  const ascension = (p: PlayerId) =>
    d.do({ type: 'ADJUST_CARD_COUNTER', player: p, cardId: p === 'p1' ? C.lord : C.khaz, counter: 'Ascension', delta: 1 });
  const boost = (id: string) => {
    boosted.push(id);
    d.do({ type: 'ADJUST_CARD_COUNTER', player: 'p1', cardId: id, counter: '+1/+1', delta: 1 });
    d.pop(card(id), '+1/+1', 'boost');
    sounds.boost();
  };
  const damage = (p: PlayerId, n: number) => {
    d.pop(p === 'p1' ? myLife : khazLife, `−${n}`, 'hurt');
    sounds.hit(n);
    d.do({ type: 'ADJUST_PLAYER_COUNTER', player: p === 'p1' ? 'p2' : 'p1', targetPlayer: p, counter: 'health', delta: -n });
  };
  /** A creature takes damage and dies (Khaz's count toward Khaz's Ascension). */
  const kill = async (id: string, n: number, strike: () => void) => {
    const { owner } = d.state.cards[id];
    d.pop(card(id), `−${n}`, 'hurt');
    strike();
    await d.wait(800);
    sounds.dies();
    d.do({ type: 'MOVE_CARD', player: owner, cardId: id, toZone: 'dustrealm', toOwner: owner });
    if (owner === 'p2') ascension('p2');
    await d.wait(800);
  };
  /**
   * Exhausts `n` more Leylines. Auto-pay counts the ones already exhausted
   * this turn toward a spell's cost, so a turn's second spell comes up short.
   */
  const payMore = (p: PlayerId, n: number) =>
    leylines(p, 'leylineRow')
      .filter((c) => !c.exhausted)
      .slice(0, n)
      .forEach((c) => d.do({ type: 'TAP_CARD', player: p, cardId: c.id, exhausted: true }));
  /** Takes the arrows away: all of them, or just those from or to one card. */
  const clearArrows = (id?: string) =>
    Object.values(d.state.arrows)
      .filter((a) => !id || a.fromCardId === id || a.toCardId === id)
      .forEach((a) => d.do({ type: 'REMOVE_ARROW', player: 'p1', arrowId: a.id }));

  /** An Edict: the Focus is spent, then the token arrives, exhausted. */
  const edict = async (p: PlayerId) => {
    d.do({ type: 'ADJUST_PLAYER_COUNTER', player: p, targetPlayer: p, counter: 'focus', delta: -1 });
    await d.wait(400);
    d.do(tokenAction(p === 'p1' ? knightToken : skeletonToken, p, p));
    await d.wait(900);
    if (p === 'p1') ascension('p1');
    await d.wait(300);
  };

  // ---------- Khaz's side ----------
  const khazLeyline = async () => {
    sounds.plays();
    d.do({ type: 'MOVE_CARD', player: 'p2', cardId: leylines('p2', 'hand')[0].id, toZone: 'leylineRow', toOwner: 'p2' });
    await d.wait(900);
  };
  const khazCasts = async (id: string) => {
    sounds.plays();
    d.do({ type: 'MOVE_CARD', player: 'p2', cardId: id, toZone: 'field', toOwner: 'p2' });
    await d.wait(1300);
  };
  /** Tempting Fragment's start-of-turn trigger: it floats in, Khaz loses 2 Life, and it's done. */
  const fragmentTakesItsPrice = async () => {
    await d.wait(1600);
    damage('p2', 2);
    await d.wait(900);
    d.do({ type: 'RESOLVE_TRIGGER', player: 'p2', cardId: C.fragment });
    await d.wait(700);
  };
  const khazAttacks = async (ids: string[]) => {
    sounds.attack(ids.length);
    ids.forEach((id) =>
      d.do({ type: 'TAP_CARD', player: 'p2', cardId: id, exhausted: true }, { type: 'CREATE_ARROW', player: 'p2', fromCardId: id, toCardId: C.lord }),
    );
    await d.wait(900);
  };
  const khazPasses = async () => {
    await d.wait(500);
    sounds.passes();
    d.do({ type: 'PASS_ACTION', player: 'p2', from: 'p2' });
    await d.wait(500);
  };

  /** Both have passed: Concentrate opens with its sign's sweep (~2.6s). */
  const concentrateOpens = () => d.wait(2700);
  const newTurn = async (line: LineId) => {
    d.do({ type: 'NEW_TURN', player: 'p2', fromTurn: d.state.turn });
    await d.ask(line, { lit: ['.new-turn-btn:not(.new-turn-spacer)'], match: (a) => a.type === 'NEW_TURN' });
    sounds.newTurn();
    // "Until end of turn" is over.
    boosted.forEach((id) => d.do({ type: 'SET_CARD_COUNTER', player: 'p1', cardId: id, counter: '+1/+1', value: 0 }));
    boosted = [];
    // The turn's sweep, and the draw.
    await d.wait(2300);
  };

  // ==================== Turn 1 ====================
  await d.wait(1500);
  await d.say('t1-01-welcome', {
    title: 'Welcome, traveler',
    next: "Let's play",
  });
  await d.ask(
    't1-02-opening-hand',
    { lit: ['.mulligan-btn-keep'], match: (a) => a.type === 'KEEP_HAND' },
    { title: 'Your opening hand' },
  );
  await d.wait(2600);
  await d.say('t1-03-the-goal', { title: 'The goal', lit: [khazLife, myLife] });
  await askLeyline('t1-04-leylines', 'Leylines');
  await khazLeyline();
  await d.say('t1-05-initiative', {
    title: 'Initiative',
    lit: ['.initiative-indicator .initiative-badge'],
  });
  await askCast(C.acolyte, 't1-06-cast-acolyte', {
    title: 'Cast a creature',
  });
  await d.wait(1300);
  await d.say('t1-07-channeling', {
    title: 'Paying for cards',
    lit: [card(leylines('p1', 'leylineRow')[0].id)],
  });
  await d.say('t1-08-new-arrivals', {
    title: 'New arrivals',
    lit: [card(C.acolyte)],
  });
  await d.ask('t1-09-taking-turns', passing(), {
    title: 'Taking turns',
  });
  await d.wait(700);
  await khazPasses();
  await d.ask('t1-10-pass-again', passing());
  await concentrateOpens();
  d.do({ type: 'TAP_CARD', player: 'p2', cardId: leylines('p2', 'leylineRow')[0].id, exhausted: true });
  await d.wait(1300);
  await d.say('t1-11-concentrate', {
    title: 'Concentrate',
    lit: [khazFocus],
  });
  await d.say('t1-12-focus', {
    title: 'Focus',
    lit: [khazFocus, myFocus],
  });
  await newTurn('t1-13-new-turn');

  // ==================== Turn 2 ====================
  await khazLeyline();
  await askLeyline('t2-01-leyline');
  await d.wait(500);
  await edict('p2');
  const skeleton = newest('p2', 'Skeleton');
  await d.say('t2-02-khaz-edict', {
    title: 'Edicts',
    lit: [card(skeleton), card(C.khaz)],
  });
  await khazPasses();
  await askCast(C.knight, 't2-03-cast-knight', { title: 'Build a combo' });
  await d.wait(1300);
  ascension('p1');
  await d.say('t2-04-gain-focus', { lit: [card(C.knight), myFocus] });
  boost(C.acolyte);
  await d.wait(600);
  await d.say('t2-05-acolyte-wakes', {
    lit: [card(C.acolyte)],
  });
  await d.ask('t2-06-first-knight', choosing(C.acolyte), {
    lit: [card(C.lord)],
  });
  boost(C.acolyte);
  await d.wait(700);
  await d.ask(
    't2-07-attack',
    attacking(C.acolyte, C.khaz),
    { title: 'Attack!' },
  );
  await d.wait(1100);
  damage('p2', 3);
  await d.wait(900);
  clearArrows();
  await d.say('t2-08-clean-hit', {
    title: 'A clean hit',
    lit: [khazLife, card(C.acolyte)],
  });
  await d.ask('t2-09-pass', passing());
  await d.wait(600);
  await khazCasts(C.watcher);
  // "When this is summoned, mill 2 cards."
  sounds.dies();
  d.do({ type: 'MILL', player: 'p2', targetPlayer: 'p2', count: 2 });
  await d.wait(900);
  await d.say('t2-10-same-rules', {
    title: 'Same rules for Khaz',
    lit: [card(C.watcher)],
  });
  await khazPasses();
  await d.ask('t2-11-pass-again', passing());
  await khazPasses();
  await concentrateOpens();
  await newTurn('t2-12-new-turn');

  // ==================== Turn 3 ====================
  await khazLeyline();
  await askLeyline('t3-01-leyline');
  await d.wait(500);
  await askCast(C.skitterer, 't3-02-rush', { title: 'Rush' });
  await d.wait(1300);
  await d.ask('t3-03-hold-attack', passing(), { title: 'Hold your attack' });
  await d.wait(600);
  await khazCasts(C.shade);
  await d.say('t3-04-prepared', {
    title: 'Prepared',
    lit: [card(C.shade)],
  });
  await khazPasses();
  await d.ask('t3-05-your-edict', usingEdict(C.lord), {
    title: 'Your first Edict',
  });
  await edict('p1');
  const squire = newest('p1', 'Knight');
  await d.say('t3-06-ascension', {
    title: 'Ascension',
    lit: [card(C.lord)],
  });
  await d.ask('t3-07-boost-acolyte', choosing(C.acolyte));
  boost(C.acolyte);
  await d.wait(700);
  await d.ask('t3-08-attack', [attacking(C.skitterer, C.khaz), attacking(C.knight, C.khaz), attacking(C.acolyte, C.khaz)], {
    title: 'Attack together',
  });
  await d.wait(900);
  // Khaz blocks one attacker with two creatures, one of them only just arrived.
  const blockers = [C.shade, C.watcher];
  sounds.block();
  blockers.forEach((id) =>
    d.do({ type: 'TAP_CARD', player: 'p2', cardId: id, exhausted: true }, { type: 'CREATE_ARROW', player: 'p2', fromCardId: id, toCardId: C.skitterer }),
  );
  await d.wait(900);
  await d.say('t3-09-double-block', {
    title: 'A double block',
    lit: [card(C.shade), card(C.watcher), card(C.skitterer)],
  });
  // They strike each other at the same moment, so both die.
  await Promise.all([kill(C.skitterer, 4, () => sounds.hit(4)), kill(C.shade, 2, () => {})]);
  damage('p2', 4);
  await d.wait(900);
  clearArrows();
  await d.say('t3-10-trading-blows', {
    title: 'Trading blows',
    lit: [khazLife],
  });
  await d.ask('t3-11-pass', passing());
  await d.wait(600);
  // The blockers are exhausted, so Khaz builds up the one creature that isn't.
  sounds.plays();
  d.do({ type: 'ATTACH_CARD', player: 'p2', cardId: C.fragment, toCardId: skeleton });
  payMore('p2', 1);
  await d.wait(700);
  d.pop(card(skeleton), '+2/+2', 'boost');
  sounds.boost();
  await d.wait(900);
  await d.say('t3-12-tempting-fragment', {
    title: 'Enchantments',
    lit: [card(skeleton), card(C.fragment)],
  });
  await khazAttacks([skeleton]);
  await d.say('t3-13-counterattack', {
    title: 'Khaz strikes back',
    lit: [card(skeleton)],
    next: 'Take the hit',
  });
  damage('p1', 3);
  await d.wait(900);
  clearArrows();
  await d.say('t3-14-price-of-attacking', {
    title: 'The price of attacking',
    lit: [myLife],
  });
  await khazPasses();
  await d.ask('t3-15-pass-again', passing());
  await khazPasses();
  await concentrateOpens();
  await newTurn('t3-16-new-turn');

  // ==================== Turn 4 ====================
  await khazLeyline();
  await askLeyline('t4-01-leyline');
  await fragmentTakesItsPrice();
  await d.say('t4-02-fragment-price', {
    title: 'The price of power',
    lit: [khazLife, card(C.fragment)],
  });
  const others = [C.watcher, skeleton];
  await khazCasts(C.skirmisher);
  await khazAttacks([C.skirmisher, ...others]);
  await d.say('t4-03-under-attack', {
    title: 'Under attack',
    lit: [card(C.skirmisher), ...others.map(card)],
  });
  await d.say('t4-04-intervene', {
    title: 'Intervene',
    lit: [card(C.holyFire)],
  });
  await askCast(C.holyFire, 't4-05-cast-holy-fire', { chant: true });
  // Auto-pay covers the printed cost of 2; a third Leyline pays to Intervene.
  payMore('p1', 1);
  await d.wait(1100);
  await d.ask('t4-06-aim-holy-fire', choosing(C.skirmisher));
  d.do({ type: 'CREATE_ARROW', player: 'p1', fromCardId: C.holyFire, toCardId: C.skirmisher });
  await d.wait(800);
  await kill(C.skirmisher, 2, sounds.blast);
  clearArrows(C.skirmisher);
  d.do({ type: 'MOVE_CARD', player: 'p1', cardId: C.holyFire, toZone: 'dustrealm', toOwner: 'p1' });
  await d.wait(800);
  await d.say('t4-07-dustrealm', {
    title: 'The Dustrealm',
    lit: [area('p2', '.pile-zone-dustrealm'), area('p1', '.pile-zone-dustrealm')],
  });
  await d.say('t4-08-blocking', {
    title: 'Blocking',
    lit: others.map(card),
  });
  await d.ask('t4-09-block-watcher', blocking(C.knight, C.watcher), {
    hint: { kind: 'drag', from: `${card(C.knight)} .card-arrow-btn`, to: card(C.watcher) },
  });
  d.do({ type: 'TAP_CARD', player: 'p1', cardId: C.knight, exhausted: true });
  await d.wait(900);
  await kill(C.watcher, 2, () => sounds.hit(2));
  // Khaz's own ability: a Skeleton died (the Watcher is one), so pay 1 for another.
  payMore('p2', 1);
  d.do(tokenAction(skeletonToken, 'p2', 'p2'));
  const raised = newest('p2', 'Skeleton');
  await d.wait(900);
  damage('p1', 3);
  await d.wait(900);
  clearArrows();
  await d.say('t4-10-swiftstrike', {
    title: 'Swiftstrike',
    lit: [card(C.knight), myLife],
  });
  await d.say('t4-11-raised', {
    title: "Khaz's power",
    lit: [card(raised), card(C.khaz)],
  });
  await khazPasses();
  await d.ask('t4-12-counterattack', [attacking(C.acolyte, C.khaz), attacking(squire, C.khaz, true)], {
    title: 'Counterattack',
  });
  await d.wait(1000);
  damage('p2', 2);
  await d.wait(900);
  clearArrows();
  await d.say('t4-13-steadfast', {
    title: 'Steadfast',
    lit: [card(squire), khazLife],
  });
  await d.ask('t4-14-pass', passing());
  await d.wait(700);
  await khazPasses();
  await d.ask('t4-15-pass-again', passing());
  await khazPasses();
  await concentrateOpens();
  const saved = leylines('p1', 'leylineRow').find((c) => !c.exhausted)!.id;
  await d.ask(
    't4-16-concentrate',
    { lit: [card(saved)], match: (a) => a.type === 'TAP_CARD' && a.cardId === saved },
    { title: 'Your turn to Concentrate' },
  );
  // The first Focus this turn sets off the Acolyte, as always.
  boost(C.acolyte);
  await d.wait(1300);
  await newTurn('t4-17-new-turn');

  // ==================== Turn 5 ====================
  await khazLeyline();
  await askLeyline('t5-01-leyline');
  await fragmentTakesItsPrice();
  await d.say('t5-02-final-turn', {
    title: 'The final turn',
    lit: [khazLife, card(C.lord)],
  });
  // Khaz commits first, while your board still looks too small to win.
  await d.ask('t5-03-let-khaz-commit', passing(), { title: 'Wait for it' });
  await d.wait(600);
  // Its "Gain 4 focus" happens by itself as it's cast (cardEffects.ts).
  d.do({ type: 'MOVE_CARD', player: 'p2', cardId: C.favor, toZone: 'chants', toOwner: 'p2' });
  await d.wait(1300);
  damage('p2', 2);
  await d.wait(900);
  await d.say('t5-04-dark-bargain', {
    title: 'A dark bargain',
    lit: [khazLife, khazFocus],
  });
  d.do({ type: 'MOVE_CARD', player: 'p2', cardId: C.favor, toZone: 'dustrealm', toOwner: 'p2' });
  await khazPasses();
  await d.ask('t5-05-once-more', passing());
  await d.wait(600);
  await khazCasts(C.skirmisher2);
  payMore('p2', 2);
  await khazAttacks([C.skirmisher2, skeleton, raised]);
  await d.say('t5-06-all-in', {
    title: 'All in',
    lit: [myLife],
    next: 'Take the hit',
  });
  damage('p1', 7);
  await d.wait(900);
  clearArrows();
  await khazPasses();
  await d.ask('t5-07-the-opening', usingEdict(C.lord), { title: 'The opening' });
  await edict('p1');
  await d.ask('t5-08-boost-acolyte', choosing(C.acolyte));
  boost(C.acolyte);
  await d.wait(600);
  await d.ask('t5-09-pass', passing());
  await d.wait(600);
  await khazPasses();
  await askCast(C.knight2, 't5-10-cast-knight');
  await d.wait(1300);
  ascension('p1');
  boost(C.acolyte);
  await d.wait(600);
  await d.say('t5-11-four-knights', { lit: [card(C.acolyte), card(C.lord)] });
  await d.ask('t5-12-pass', passing());
  await d.wait(600);
  await khazPasses();
  await askCast(C.forLumoria, 't5-13-for-lumoria', {
    title: 'For Lumoria!',
    chant: true,
  });
  payMore('p1', 2);
  await d.wait(1200);
  for (let i = 0; i < 3; i += 1) {
    d.do(tokenAction(knightToken, 'p1', 'p1', { ready: true }));
    await d.wait(450);
    ascension('p1');
    await d.wait(350);
  }
  d.do({ type: 'MOVE_CARD', player: 'p1', cardId: C.forLumoria, toZone: 'dustrealm', toOwner: 'p1' });
  await d.wait(500);
  d.do({ type: 'FLIP_CARD', player: 'p1', cardId: C.lord, isFlipped: true });
  // The turn, the slam, and Curasais's battle cry (~4.4s, audio/voices.ts).
  await d.wait(4300);
  // "When this Ascends, put an Inspire counter on this."
  d.do({ type: 'ADJUST_CARD_COUNTER', player: 'p1', cardId: C.lord, counter: 'Inspire', delta: 1 });
  await d.wait(500);
  await d.say('t5-14-ascended', {
    title: 'Ascended',
    lit: [card(C.lord)],
  });
  await d.ask(
    't5-15-finish-it',
    [attacking(C.acolyte, C.khaz), attacking(C.knight, C.khaz), attacking(squire, C.khaz, true)],
    { title: 'Finish it' },
  );
  await d.wait(1100);
  damage('p2', 6);
  await d.wait(1900);
}
