import type { PlayerId } from '../engine/types';
import { C } from './decks';
import type { LineId } from './lines';
import { sounds } from './sounds';
import { area, attacking, blocking, card, casting, choosing, letting, playingLeyline, taking, usingEdict, type Director, type Want } from './director';

// The guided game, played to the Comprehensive Rules 2.3 by the real rules
// engine: the script only asks for the player's moves and makes Khaz's. Six
// turns; the decks are stacked (decks.ts) so it always goes like this:
//
//  T1 (your Initiative)   Dawnsong Acolyte. No one can do more, so Concentrate
//                         begins by itself, and Khaz gains a Focus.
//  T2 (Khaz's)            Khaz's Edict makes a Skeleton. Knight of the Final
//                         Light sets off the Acolyte and Curasais: a 3/3
//                         attacks right after that Action, Khaz 20 → 17. Khaz
//                         casts Bonefield Watcher: pointing at a card to read
//                         it. The Focus is saved.
//  T3 (yours)             The Nexus Lord turn: your Edict, +1/+1 on the
//                         Acolyte. Khaz casts Hollow Shade (Prepared). You
//                         cast Shardling Skitterer (Rush) and attack with
//                         three; the Shade blocks the Skitterer and both die,
//                         17 → 13. Tempting Fragment makes the Skeleton a
//                         3/3, and it and the Watcher hit back: you 20 → 15.
//  T4 (Khaz's)            The Fragment costs Khaz 2, 13 → 11. Oathbound
//                         Skirmisher and everyone else attack. Holy Fire with
//                         Intervene stops it (Khaz pays 1 to raise a Skeleton),
//                         your Knight blocks the Watcher, one gets through:
//                         you 15 → 12. Attacking as your whole Action,
//                         11 → 9. Your spare Leyline Concentrates.
//  T5 (yours)             The Fragment again, 9 → 7. Edict; hold the attack.
//                         Khaz attacks with a second Skirmisher and a 1/1: one
//                         blocked, you 12 → 11. A second Knight of the Final
//                         Light, and Khaz is out of Actions, so you go on: For
//                         Lumoria! makes seven Knights and Curasais Ascends.
//  T6 (Khaz's)            The Fragment, 7 → 5. Curasais's start-of-turn
//                         counter. Echoing Prayer for 3 Focus. Khaz goes all
//                         in; no blocks, you 11 → 6. The Ascended Edict, and
//                         eight attack an exhausted board for 12.

const PASS = area('p1', '.pass-action-btn:not(.attack-btn)');
const ATTACK = area('p1', '.attack-btn');
const FIELD = area('p1', '.field-zone');
const ROW = area('p1', '.leyline-row-zone');
const myFocus = area('p1', '.counter-focus');
const myLife = area('p1', '.counter-health');
const khazFocus = area('p2', '.counter-focus');
const khazLife = area('p2', '.counter-health');
const STACK = '.stack-line';
const TRACK = '.turn-track';

export async function playTutorial(d: Director): Promise<void> {
  const leylines = (p: PlayerId, zone: 'hand' | 'leylineRow') => d.cards((c) => c.owner === p && c.zone === zone && c.type === 'Leyline');
  const tokens = (p: PlayerId, name: string) => d.cards((c) => c.owner === p && c.zone === 'field' && c.type === 'Token' && c.name.includes(name)).map((c) => c.id);

  // ---------- What the player is asked to do ----------
  /** End Action, or Pass Action, beside the Lord. */
  const passing = (): Want => ({
    lit: [PASS],
    match: (a) => a.type === 'PASS_ACTION',
  });
  const askLeyline = (line: LineId, title?: string) => {
    const hand = leylines('p1', 'hand').map((c) => c.id);
    return d.ask(line, playingLeyline(hand, ROW), { title, hint: { kind: 'drag', at: [card(hand[0])], to: ROW } });
  };
  const askCast = (id: string, line: LineId, title?: string) => d.ask(line, casting(id, FIELD), { title, hint: { kind: 'drag', at: [card(id)], to: FIELD } });
  /** Khaz lets a spell or ability by, and it's been seen to happen: a creature lands, a Chant does its work. */
  const itResolves = async () => {
    await d.khazAnswers();
    await d.wait(700);
  };

  // ---------- Khaz's side ----------
  const khazLeyline = async () => {
    await d.wait(500);
    sounds.plays();
    d.do({ type: 'MOVE_CARD', player: 'p2', cardId: leylines('p2', 'hand')[0].id, toZone: 'leylineRow', toOwner: 'p2' });
    await d.wait(900);
  };
  /** Onto the stack, where it waits for the player's OK. */
  const khazCasts = async (id: string, toCardId?: string) => {
    await d.wait(700);
    d.do({ type: 'CAST', player: 'p2', cardId: id, way: 'hand', ...(toCardId ? { toCardId } : {}) });
    await d.calm();
    await d.wait(700);
  };
  const khazEdict = async () => {
    await d.wait(700);
    d.do({ type: 'LORD_ABILITY', player: 'p2', cardId: C.khaz, ability: 'front.edict' });
    await d.calm();
  };
  const khazAttacks = async (ids: string[]) => {
    await d.wait(600);
    d.do({ type: 'DECLARE_ATTACKERS', player: 'p2', attacks: ids.map((cardId) => ({ cardId })) });
    await d.wait(900);
    await d.calm();
  };
  /** Khaz's Action goes over, if it hasn't by itself. */
  const khazPasses = async () => {
    await d.wait(600);
    if (d.state.actionHolder !== 'p2' || d.state.concentrate) return;
    sounds.passes();
    d.do({ type: 'PASS_ACTION', player: 'p2', from: 'p2' });
    await d.wait(1300);
  };
  /** Tempting Fragment's start-of-turn trigger: it floats in, and Khaz loses 2 Life. */
  const fragmentTakesItsPrice = async () => {
    await d.wait(1900);
    d.do({ type: 'RESOLVE_TRIGGER', player: 'p2', cardId: C.fragment, turn: d.state.turn });
    await d.calm();
    await d.wait(500);
  };

  // ---------- The end of a turn ----------
  /** Concentrate has begun, and its opening has played out. */
  const concentrateOpens = async () => {
    await d.until(() => !!d.state.concentrate && !!document.querySelector('.concentrate-banner:not(.is-opening)'));
    await d.wait(300);
  };
  const khazConcentrates = async () => {
    d.do({ type: 'TAP_CARD', player: 'p2', cardId: leylines('p2', 'leylineRow').find((c) => !c.exhausted)!.id, exhausted: true });
    await d.wait(1500);
  };
  const newTurn = async (line: LineId) => {
    d.do({ type: 'NEW_TURN', player: 'p2', fromTurn: d.state.turn });
    await d.ask(line, { lit: [area('p1', '.new-turn-btn:not(.new-turn-spacer)')], match: (a) => a.type === 'NEW_TURN' });
    // The turn's sweep, and the draw.
    await d.wait(2300);
  };

  // ==================== Turn 1 ====================
  await d.wait(1500);
  await d.say('t1-01-welcome', { title: 'Welcome, traveler', next: "Let's play" });
  await d.ask('t1-02-opening-hand', { lit: ['.mulligan-btn-keep'], match: (a) => a.type === 'KEEP_HAND' }, { title: 'Your opening hand' });
  await d.wait(2600);
  await d.say('t1-03-the-goal', { title: 'The goal', lit: [khazLife, myLife] });
  await d.say('t1-04-phases', { title: 'The phases of a turn', lit: [TRACK] });
  await askLeyline('t1-05-leylines', 'Leylines');
  await khazLeyline();
  await d.say('t1-06-initiative', { title: 'Initiative', lit: ['.initiative-indicator .initiative-badge'] });
  d.holdStack(true);
  await askCast(C.acolyte, 't1-07-cast-acolyte', 'Cast a creature');
  await d.calm();
  await d.wait(500);
  await d.say('t1-08-channeling', { title: 'Paying for cards', lit: [card(leylines('p1', 'leylineRow')[0].id)] });
  await d.say('t1-09-the-stack', { title: 'The stack', lit: [STACK] });
  d.holdStack(false);
  await d.khazAnswers();
  await concentrateOpens();
  await d.say('t1-10-no-actions', { title: 'No Actions left', lit: [TRACK] });
  await khazConcentrates();
  await d.say('t1-11-concentrate', { title: 'Concentrate', lit: [card(leylines('p2', 'leylineRow')[0].id), khazFocus] });
  await d.say('t1-12-focus', { title: 'Focus', lit: [khazFocus, myFocus] });
  await newTurn('t1-13-new-turn');

  // ==================== Turn 2 ====================
  await askLeyline('t2-01-leyline');
  await khazLeyline();
  await khazEdict();
  await d.ask('t2-02-khaz-edict', letting(), { title: 'Edicts', lit: [card(C.khaz)] });
  await d.calm();
  await d.wait(1200);
  const [skeleton] = tokens('p2', 'Skeleton');
  await d.say('t2-03-new-arrivals', { title: 'New arrivals', lit: [card(skeleton)] });
  await askCast(C.knight, 't2-04-cast-knight', 'Build a combo');
  await itResolves();
  await d.say('t2-05-acolyte-wakes', { lit: [card(C.acolyte), card(C.knight), myFocus] });
  await d.ask('t2-06-first-knight', choosing(C.acolyte));
  await d.calm();
  await d.say('t2-07-ways-to-attack', { title: 'When you can attack', lit: [ATTACK, card(C.acolyte), TRACK] });
  await d.ask('t2-08-attack', attacking([C.acolyte], ATTACK), { title: 'Attack!' });
  await d.khazAnswers();
  await d.say('t2-09-clean-hit', { title: 'A clean hit', lit: [khazLife, card(C.acolyte)] });
  d.holdStack(true);
  await khazCasts(C.watcher);
  await d.watchFor('t2-10-hover', d.pointedAt(C.watcher, 1500), {
    title: 'Reading a card',
    lit: [STACK],
    hint: { kind: 'tap', at: [card(C.watcher)] },
    orElseMs: 9000,
    aside: true,
  });
  await d.say('t2-11-watcher', { title: 'Reading a card', lit: [STACK], aside: true });
  d.holdStack(false);
  d.letIt();
  await d.calm();
  await d.wait(1200);
  await d.ask('t2-12-save-focus', passing(), { lit: [myFocus] });
  await concentrateOpens();
  await newTurn('t2-13-new-turn');

  // ==================== Turn 3 ====================
  await askLeyline('t3-01-leyline');
  await khazLeyline();
  await d.say('t3-02-lord-stats', { title: 'My three numbers', showcase: 'lord-stats' });
  await d.watchFor('t3-03-your-lord', () => !!document.querySelector('.lord-menu'), {
    title: 'Your Nexus Lord',
    lit: [card(C.lord), myFocus],
    hint: { kind: 'tap', at: [card(C.lord)] },
  });
  await d.ask('t3-04-your-edict', usingEdict(C.lord), { title: 'Your first Edict' });
  await itResolves();
  await d.ask('t3-05-boost-acolyte', choosing(C.acolyte));
  await d.calm();
  const [squire] = tokens('p1', 'Knight');
  await d.say('t3-06-ascension', { title: 'Ascension', lit: [card(C.lord), card(squire)] });
  await d.ask('t3-07-end-action', passing(), { title: 'Hold your attack' });
  await d.wait(1200);
  await khazCasts(C.shade);
  await d.ask('t3-08-prepared', letting(), { title: 'Prepared' });
  await d.calm();
  await khazPasses();
  await askCast(C.skitterer, 't3-09-rush', 'Rush');
  await itResolves();
  await d.ask('t3-10-attack', attacking([C.skitterer, C.knight, C.acolyte], ATTACK), { title: 'Attack together' });
  await d.calm();
  await d.wait(THINK);
  d.letIt();
  await d.wait(900);
  d.do({ type: 'DECLARE_BLOCKERS', player: 'p2', blocks: [{ cardId: C.shade, attacker: C.skitterer }] });
  await d.wait(900);
  await d.say('t3-11-blocked', { title: 'Blocked', lit: [card(C.shade), card(C.skitterer)] });
  // Hollow Shade's death triggers Khaz's Lord: explained while it's on the stack. Khaz turns it down.
  await d.khazDecides();
  await d.say('t3-12-khaz-trigger', { title: "Khaz's trigger", lit: [STACK, card(C.khaz)] });
  await d.khazAnswers();
  await d.say('t3-13-trading-blows', { title: 'Trading blows', lit: [khazLife, area('p2', '.pile-zone-dustrealm'), area('p1', '.pile-zone-dustrealm')] });
  await khazCasts(C.fragment, skeleton);
  await d.ask('t3-14-tempting-fragment', letting(), { title: 'Enchantments', lit: [card(skeleton)] });
  await d.calm();
  await d.wait(900);
  await khazAttacks([skeleton, C.watcher]);
  await concentrateOpens();
  await d.say('t3-15-price-of-attacking', { title: 'The price of attacking', lit: [myLife] });
  await newTurn('t3-16-new-turn');

  // ==================== Turn 4 ====================
  await askLeyline('t4-01-leyline');
  await khazLeyline();
  await fragmentTakesItsPrice();
  await d.say('t4-02-fragment-price', { title: 'The price of power', lit: [khazLife, card(C.fragment)] });
  await khazCasts(C.skirmisher);
  await d.ask('t4-03-skirmisher', letting(), { title: 'Khaz attacks' });
  await d.calm();
  await d.wait(900);
  d.skipWindows = false;
  await khazAttacks([C.skirmisher, skeleton, C.watcher]);
  await d.say('t4-04-intervene', { title: 'Under attack', lit: [card(C.holyFire), card(C.skirmisher), card(skeleton), card(C.watcher)] });
  await d.ask('t4-05-cast-holy-fire', casting(C.holyFire, FIELD, C.skirmisher), { title: 'Intervene', hint: { kind: 'drag', at: [card(C.holyFire)], to: FIELD } });
  await d.wait(300);
  // Unless it was dropped right on it.
  if (d.top?.stage === 'choose' && d.top.who === 'p1') await d.ask('t4-06-aim-holy-fire', choosing(C.skirmisher));
  // They let it by, and pay 1 to raise a Skeleton.
  await d.khazDecides();
  await d.say('t4-07-raised', { title: "Khaz's trigger again", lit: [STACK, card(C.khaz)] });
  await d.khazAnswers(1);
  await d.wait(700);
  await d.say('t4-08-dustrealm', { title: 'The Dustrealm', lit: [area('p2', '.pile-zone-dustrealm'), area('p1', '.pile-zone-dustrealm')] });
  const raised = tokens('p2', 'Skeleton').find((id) => id !== skeleton)!;
  d.skipWindows = true;
  await d.ask('t4-09-continue', letting());
  await d.ask('t4-10-block', blocking(C.knight, C.watcher), { title: 'Blocking' });
  await d.khazAnswers();
  await d.wait(600);
  await d.say('t4-11-swiftstrike', { title: 'Swiftstrike', lit: [card(C.knight), myLife] });
  await d.ask('t4-12-attack-as-action', attacking([C.acolyte, squire], ATTACK), { title: 'Attack as your Action' });
  await d.khazAnswers();
  await concentrateOpens();
  const saved = leylines('p1', 'leylineRow').find((c) => !c.exhausted)!.id;
  await d.say('t4-13-only-concentrate', { title: 'Who can Concentrate', lit: [card(saved), '.concentrate-banner'] });
  await d.ask('t4-14-concentrate', { lit: [card(saved)], match: (a) => a.type === 'TAP_CARD' && a.cardId === saved }, { title: 'Your turn to Concentrate' });
  await d.wait(1600);
  await newTurn('t4-15-new-turn');

  // ==================== Turn 5 ====================
  await askLeyline('t5-01-leyline');
  await khazLeyline();
  await fragmentTakesItsPrice();
  await d.say('t5-02-the-plan', { title: 'The plan', lit: [khazLife, card(C.lord)] });
  await d.ask('t5-03-edict', usingEdict(C.lord));
  await itResolves();
  await d.ask('t5-04-boost-acolyte', choosing(C.acolyte));
  await d.calm();
  await d.ask('t5-05-end-action', passing(), { title: 'Timing your attack', lit: [card(skeleton), card(raised)] });
  await d.wait(1200);
  await khazCasts(C.skirmisher2);
  await d.ask(null, letting());
  await d.calm();
  await d.wait(900);
  await khazAttacks([C.skirmisher2, raised]);
  await d.ask('t5-06-block', blocking(C.knight, C.skirmisher2), { title: 'Your block' });
  // Another Skeleton for the Skirmisher.
  await d.khazAnswers(1);
  await d.wait(900);
  await askCast(C.knight2, 't5-07-cast-knight');
  await itResolves();
  await d.ask('t5-08-end-action', passing(), { lit: [card(skeleton)] });
  await d.wait(2900);
  await d.say('t5-09-action-stays', { title: 'No Actions left', lit: [area('p2', '.pass-action-btn'), PASS] });
  await d.say('t5-10-leadership', { title: 'Leadership', showcase: 'leadership' });
  await askCast(C.forLumoria, 't5-11-for-lumoria', 'For Lumoria!');
  await d.khazAnswers();
  // The turn, the slam, and Curasais's battle cry (~4.4s, audio/voices.ts).
  await d.until(() => d.state.cards[C.lord].isFlipped);
  await d.wait(3600);
  await d.calm();
  await d.say('t5-12-ascended', { title: 'Ascended', lit: [card(C.lord)] });
  await d.ask('t5-13-finish-turn', [passing(), passing()]);
  await concentrateOpens();
  await khazConcentrates();
  await newTurn('t5-14-new-turn');

  // ==================== Turn 6 ====================
  await d.ask('t6-01-decline', { lit: [area('p1', '.decline-leyline-btn')], match: (a) => a.type === 'DECLINE_LEYLINE' });
  await khazLeyline();
  await fragmentTakesItsPrice();
  await d.wait(900);
  await d.ask('t6-02-start-of-turn', { lit: ['.turn-triggers', '.turn-trigger'], at: ['.turn-trigger:not(.is-resolving)'], match: (a) => a.type === 'RESOLVE_TRIGGER' && a.cardId === C.lord }, { title: 'Start of turn' });
  await d.wait(300);
  await d.ask('t6-03-counter', choosing(C.knight, C.knight2));
  await d.calm();
  await khazEdict();
  await d.ask(null, letting());
  await d.calm();
  await d.wait(900);
  await khazPasses();
  await askCast(C.prayer, 't6-04-prayer', 'Gather your Focus');
  await d.until(() => d.top?.who === 'p1');
  await d.ask('t6-05-three-focus', taking(1));
  await itResolves();
  const [ready, ready2] = tokens('p2', 'Skeleton').filter((id) => id !== skeleton && !d.state.cards[id].exhausted);
  await d.ask('t6-06-end-action', passing(), { title: 'One more step', lit: [skeleton, ready, ready2].map(card) });
  await d.wait(1200);
  await khazCasts(C.wraith);
  await d.ask(null, letting());
  await d.calm();
  await d.wait(900);
  await khazAttacks([skeleton, ready, ready2]);
  await d.ask('t6-07-no-blocks', blocking(), { title: 'All in', lit: [myLife] });
  await d.wait(900);
  await d.calm();
  await d.wait(600);
  await d.ask('t6-08-ascended-edict', usingEdict(C.lord), { title: 'The opening' });
  await itResolves();
  const everyone = d.cards((c) => c.owner === 'p1' && c.zone === 'field' && !c.exhausted && c.id !== tokens('p1', 'Knight').at(-1)).map((c) => c.id);
  await d.ask('t6-09-finish-it', attacking(everyone, ATTACK, true), { title: 'Finish it' });
  await d.khazAnswers();
  await d.until(() => d.state.players.p2.health <= 0);
  await d.calm();
  await d.wait(900);
}

/** Khaz looks over an attack before answering it. */
const THINK = 700;
