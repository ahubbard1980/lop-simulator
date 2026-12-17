import { tokenOptionsFor } from './cardEffects';
import { banishedTokens, canPayResonance, cardsInZone, drawCards, movedCounters, newTokenId, nextSharedZoneIndex, nextZoneIndex, payFor, payResonance, playerName, pushLog, sendToDustrealm, topZoneIndex, tallyOf } from './boardOps';
import { affinityOf, isCreature, isMorphed, isType } from './creatureTypes';
import { arrivesReady, isAscended } from './keywords';
import { rollDie } from './rng';
import { mightBeTougher, statsOf } from './stats';
import type { CardInstance, GameState, Pending, PlayerId, TempEffect } from './types';

// The building blocks abilities are written with (lordAbilities.ts): who and
// what they can choose (Ctx, Pick), and what they do (Fx). Everything runs
// inside the reducer on its draft, so it reads and writes nothing but the
// state: both online clients get the same result from the same action.

export const other = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** What an ability can see. */
export interface Ctx {
  state: GameState;
  /** Who controls it, and the player across from them. */
  me: PlayerId;
  enemy: PlayerId;
  /** Whoever is choosing: usually `me`. */
  who: PlayerId;
  lord: CardInstance;
  /** What's been chosen, choice by choice (card ids; a Nexus Lord's id stands for its player). */
  picks: string[][];
  n: number;
  cardIds: string[];
}

/** One choice of cards. */
export interface Pick {
  prompt: string;
  min: number;
  max: number | ((c: Ctx) => number);
  legal: (c: Ctx) => CardInstance[];
  /** Nothing legal: why it can't be used ("No Plant to choose"). */
  none?: string;
  /** Chosen from a row of cards in the prompt, not on the board: a hand, a Dustrealm, the top of a deck. */
  list?: boolean;
  /** More to show in that row, which can't be chosen. */
  show?: (c: Ctx) => CardInstance[];
  /** How many times one card can be chosen (counters removed from it, damage put on it). Once, if left out. */
  each?: (card: CardInstance, c: Ctx) => number;
  /** What each choice of a card stands for, when it can be chosen more than once. */
  unit?: string;
  /** Always ask, even with a single thing to choose: there may be more to come. */
  wait?: boolean;
}

// ---------- Reading the board ----------

export const all = (state: GameState): CardInstance[] => Object.values(state.cards);

export const lordOf = (state: GameState, player: PlayerId): CardInstance | undefined =>
  all(state).find((c) => c.zone === 'nexusLord' && c.owner === player);

const byPlace = (a: CardInstance, b: CardInstance) => a.zoneIndex - b.zoneIndex;

/** Creatures on the field: `player`'s, or everyone's; of these types, if any are named. */
export function creatures(state: GameState, player: PlayerId | null, ...types: string[]): CardInstance[] {
  return all(state)
    .filter((c) => c.zone === 'field' && isCreature(c) && !c.attachedTo && (player === null || c.owner === player) && (types.length === 0 || isType(c, ...types)))
    .sort(byPlace);
}

/** Permanents: everything on the field and in the Leyline Rows. (A Lord is a player, not a permanent.) */
export const permanents = (state: GameState): CardInstance[] => all(state).filter((c) => c.zone === 'field' || c.zone === 'leylineRow').sort(byPlace);

export const counters = (card: CardInstance | undefined, name: string): number => card?.counters[name] ?? 0;

export const zone = (state: GameState, player: PlayerId, name: 'hand' | 'deck' | 'dustrealm' | 'leylineRow'): CardInstance[] => cardsInZone(state, player, name);

// ---------- Doing things ----------

export class Fx implements Ctx {
  state: GameState;
  me: PlayerId;
  enemy: PlayerId;
  who: PlayerId;
  lord: CardInstance;
  picks: string[][];
  n: number;
  cardIds: string[];
  /** The button pressed, when it was a question. */
  option: number;
  private item: Source;
  private asked = 0;
  /** Where what it asks joins the queue: the front, or (a trigger) behind what's already waiting. */
  private at: number;

  constructor(draft: GameState, item: Source, option = 0, behind = false) {
    this.at = behind ? (draft.pending?.length ?? 0) : 0;
    this.state = draft;
    this.item = item;
    this.me = item.player;
    this.enemy = other(item.player);
    this.who = item.who;
    this.lord = draft.cards[item.cardId];
    this.picks = item.picks ?? [];
    this.n = item.n ?? 0;
    this.cardIds = item.cardIds ?? [];
    this.option = option;
  }

  log(message: string) {
    pushLog(this.state, this.me, message);
  }
  name(p: PlayerId): string {
    return playerName(this.state, p);
  }
  card(id: string | undefined): CardInstance | undefined {
    return id ? this.state.cards[id] : undefined;
  }
  /** What was chosen at choice `i`, as long as it's still in play. */
  chosen(i = 0): CardInstance[] {
    return (this.picks[i] ?? [])
      .map((id) => this.state.cards[id])
      .filter((c): c is CardInstance => !!c && (c.zone === 'field' || c.zone === 'leylineRow' || c.zone === 'nexusLord'));
  }
  mine(...types: string[]) {
    return creatures(this.state, this.me, ...types);
  }
  theirs(...types: string[]) {
    return creatures(this.state, this.enemy, ...types);
  }

  // Counters

  counter(target: CardInstance | undefined, name: string, n = 1) {
    if (!target || n <= 0) return;
    target.counters[name] = (target.counters[name] ?? 0) + n;
    // Frost exhausts what it lands on. (A Lord never exhausts: its abilities cost more.)
    if (name === 'Frost' && target.zone !== 'nexusLord') target.exhausted = true;
    this.log(`${n === 1 ? `${/^[AI]/.test(name) ? 'An' : 'A'} ${name} counter goes` : `${n} ${name} counters go`} on ${target.name} (${target.counters[name]})`);
  }
  uncounter(target: CardInstance | undefined, name: string, n = 1): number {
    if (!target) return 0;
    const gone = Math.min(n, target.counters[name] ?? 0);
    const left = (target.counters[name] ?? 0) - gone;
    if (left > 0) target.counters[name] = left;
    else delete target.counters[name];
    return gone;
  }

  /** Counters moved onto a card, which isn't putting them there. */
  moved(target: CardInstance, name: string, n = 1) {
    target.counters[name] = (target.counters[name] ?? 0) + n;
    const key = `${target.id}|${name}`;
    movedCounters.set(key, (movedCounters.get(key) ?? 0) + n);
  }

  // Players

  draw(n: number, player: PlayerId = this.me) {
    const drew = drawCards(this.state, player, n);
    this.log(`${this.name(player)} draws ${drew}`);
  }
  focus(n: number, player: PlayerId = this.me) {
    this.state.players[player].focus += n;
    this.log(`${this.name(player)} gains ${n} Focus (${this.state.players[player].focus})`);
  }
  gainLife(n: number) {
    const p = this.state.players[this.me];
    p.health += n;
    const use = tallyOf(this.state, this.me);
    use.healed = (use.healed ?? 0) + n;
    this.log(`${p.name} gains ${n} life (${p.health})`);
  }
  loseLife(player: PlayerId, n: number) {
    const p = this.state.players[player];
    p.health = Math.max(0, p.health - n);
    this.log(`${p.name} loses ${n} life (${p.health})`);
  }
  discard(card: CardInstance) {
    sendToDustrealm(this.state, card);
  }
  siphon(n: number) {
    siphonFocus(this.state, this.me, n);
  }
  /** Look at the top `n` cards and put any on the bottom; then go on to `then`. */
  learn(n: number, then?: string) {
    const count = Math.min(n, zone(this.state, this.me, 'deck').length);
    if (count === 0) return false;
    const use = tallyOf(this.state, this.me);
    use.learned = (use.learned ?? 0) + 1;
    this.log(`${this.name(this.me)} Learns ${n}`);
    this.ask('learn', { n: count, then });
    return true;
  }

  // Creatures

  /** Conjures tokens, written as on the card: conjure('1/1 corrupt Skeleton'). */
  conjure(phrase: string, count = 1, opts: { ready?: boolean; counters?: Record<string, number>; size?: number } = {}): CardInstance[] {
    const tmpl = tokenOptionsFor({ rulesText: `Conjure a ${phrase}.` })[0]?.template;
    if (!tmpl || count <= 0) return [];
    const made: CardInstance[] = [];
    for (let i = 0; i < count; i += 1) {
      const id = newTokenId();
      const ready = opts.ready || arrivesReady(tmpl.rulesText, isAscended(this.state, this.me));
      this.state.cards[id] = {
        id,
        name: tmpl.name,
        type: 'Token',
        owner: this.me,
        zone: 'field',
        position: { x: 50, y: 50 },
        zoneIndex: nextZoneIndex(this.state, this.me, 'field'),
        exhausted: !ready,
        faceDown: false,
        revealedTo: [],
        isFlipped: false,
        counters: { ...(opts.counters ?? {}) },
        power: opts.size ?? tmpl.power,
        toughness: opts.size ?? tmpl.toughness,
        affinity: tmpl.affinity,
        imageUrl: tmpl.imageUrl,
        rulesText: tmpl.rulesText,
        arrivedTurn: this.state.turn,
      };
      made.push(this.state.cards[id]);
    }
    const t = made[0];
    this.log(`${this.name(this.me)} conjures ${count === 1 ? 'a' : count} ${t.power ?? 'X'}/${t.toughness ?? 'X'} ${t.name}${count === 1 ? '' : 's'}`);
    return made;
  }
  /** "Until end of turn" (see TempEffect). */
  until(target: CardInstance | undefined, change: TempEffect) {
    if (target) (target.temp ??= []).push(change);
  }
  ready(target: CardInstance | undefined, quiet = false) {
    if (!target) return;
    // Frosted: it loses a Frost counter instead.
    if (target.exhausted && this.uncounter(target, 'Frost')) {
      this.log(`${target.name} loses a Frost counter instead of readying`);
      return;
    }
    target.exhausted = false;
    target.resonanceLocked = false;
    if (!quiet) this.log(`${target.name} readies`);
  }
  kill(target: CardInstance | undefined, why = 'is destroyed'): boolean {
    if (!target || target.zone !== 'field') return false;
    if (why === 'is destroyed' && this.state.turnUse?.[target.owner]?.unbreakable) {
      this.log(`${target.name} can't be destroyed this turn`);
      return false;
    }
    this.log(`${target.name} ${why}`);
    // "If this has a Resolve counter on it and would die, banish it instead."
    if (counters(target, 'Resolve') || counters(target, 'Adrenaline')) {
      this.log(`${target.name} is banished instead of dying`);
      this.banish(target);
      return true;
    }
    sendToDustrealm(this.state, target);
    return true;
  }
  banish(target: CardInstance | undefined) {
    if (!target) return;
    if (target.type === 'Token') {
      banishedTokens.add(target.id);
      delete this.state.cards[target.id];
      return;
    }
    if (target.home) target.owner = target.home;
    delete target.home;
    target.zoneIndex = topZoneIndex(this.state, target.owner, 'banished');
    target.zone = 'banished';
    target.faceDown = false;
    target.exhausted = false;
    target.attachedTo = undefined;
    target.counters = {};
  }
  /** Damage to a creature, or to a player (their Lord's card). */
  damage(target: CardInstance | undefined, n: number) {
    if (!target || n <= 0) return;
    if (target.zone === 'nexusLord') {
      const p = this.state.players[target.owner];
      p.health = Math.max(0, p.health - n);
      this.log(`${this.lord.name.split(',')[0]} inflicts ${n} damage on ${p.name} (${p.health})`);
      if (target.owner !== this.me) {
        const use = tallyOf(this.state, this.me);
        use.dealt = (use.dealt ?? 0) + n;
      }
      return;
    }
    if (target.zone !== 'field') return;
    let left = n;
    const resist = isMorphed(target) ? 0 : [...(target.rulesText ?? '').matchAll(/(?:^|[,\n])\s*Resistance (\d+)/gi)].reduce((s, m) => s + Number(m[1]), 0);
    left = Math.max(0, left - resist);
    const warded = this.uncounter(target, 'Ward', left);
    left -= warded;
    const stopped = [resist ? `Resistance ${resist}` : '', warded ? `${warded} Ward counter${warded === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
    this.log(`${this.lord.name.split(',')[0]} inflicts ${n} damage on ${target.name}${stopped ? ` — ${stopped} prevent${warded > 1 || (resist && warded) ? '' : 's'} ${n - left}` : ''}`);
    if (left <= 0) return;
    target.damage = (target.damage ?? 0) + left;
    const now = statsOf(this.state, target);
    if (!now || target.damage < now.defense) return;
    // Something in play may make it tougher than this can work out: ask.
    if (mightBeTougher(this.state, target)) this.ask('dies', { cardIds: [target.id], who: target.owner });
    else this.kill(target);
  }
  /** Puts a card onto the field from anywhere else, under this player's control. */
  enter(target: CardInstance | undefined, opts: { ready?: boolean } = {}) {
    if (!target) return;
    if (target.owner !== this.me) {
      target.home ??= target.owner;
      target.owner = this.me;
    }
    target.zoneIndex = nextZoneIndex(this.state, this.me, 'field');
    target.zone = 'field';
    target.faceDown = false;
    target.revealedTo = [];
    target.attachedTo = undefined;
    target.counters = {};
    target.arrivedTurn = this.state.turn;
    target.exhausted = isCreature(target) && !opts.ready && !arrivesReady(target.rulesText, isAscended(this.state, this.me));
    delete target.damage;
    delete target.temp;
  }
  /** Plays a card from wherever it is: a Chant onto the stack, anything else onto the field. */
  play(target: CardInstance | undefined, opts: { free?: boolean } = {}) {
    if (!target) return;
    if (!opts.free) payFor(this.state, target, this.me, this.me);
    if (target.type === 'Chant') {
      if (target.owner !== this.me) {
        target.home ??= target.owner;
        target.owner = this.me;
      }
      target.zoneIndex = nextSharedZoneIndex(this.state, 'chants');
      target.zone = 'chants';
      target.faceDown = false;
      target.exhausted = false;
      target.revealedTo = [];
    } else this.enter(target);
    this.log(`${this.name(this.me)} casts ${target.name}${opts.free ? ' without paying for it' : ''}`);
  }
  steal(target: CardInstance | undefined) {
    if (!target || target.owner === this.me) return;
    const from = target.owner;
    target.home ??= from;
    target.owner = this.me;
    target.zoneIndex = nextZoneIndex(this.state, this.me, 'field');
    target.exhausted = false;
    target.arrivedTurn = this.state.turn;
    this.until(target, { returnTo: from, keyword: 'Rush', note: 'Yours this turn' });
    this.log(`${this.name(this.me)} takes control of ${target.name} until end of turn`);
  }

  // Dice and payments

  /** Rolls a d6; the log line is what throws the die on screen (DiceFx). */
  roll(): number {
    const { result, nextSeed } = rollDie(6, this.state.rngState);
    this.state.rngState = nextSeed;
    const use = tallyOf(this.state, this.me);
    use.rolled = (use.rolled ?? 0) + 1;
    this.log(`${this.name(this.me)} rolls a ${result} (d6)`);
    return result;
  }
  canPay(n: number, player: PlayerId = this.me): boolean {
    return canPayResonance(this.state, player, n);
  }
  pay(n: number, player: PlayerId = this.me): boolean {
    if (!canPayResonance(this.state, player, n)) return false;
    payResonance(this.state, player, n);
    this.log(`${this.name(player)} pays ${n} Resonance`);
    return true;
  }

  /** Stop here for a choice: the ability goes on at its step `step`. */
  ask(step: string, opts: { who?: PlayerId; n?: number; cardIds?: string[]; then?: string; picks?: string[][] } = {}) {
    this.asked += 1;
    const next: Pending = {
      id: `${this.item.id}.${this.item.step ?? ''}${step}${this.asked}`,
      player: this.me,
      cardId: this.item.cardId,
      ability: this.item.ability,
      stage: 'choose',
      who: opts.who ?? this.me,
      step,
      ...(opts.picks ? { picks: opts.picks } : {}),
      ...(opts.n !== undefined ? { n: opts.n } : {}),
      ...(opts.cardIds ? { cardIds: opts.cardIds } : {}),
      ...(opts.then ? { then: opts.then } : {}),
    };
    // Ahead of whatever else is waiting, after anything this same step asked.
    (this.state.pending ??= []).splice(this.at + this.asked - 1, 0, next);
  }
}

/** The ability being carried out: one that was waiting, or one that happens at once. */
export type Source = { id: string; step?: string; player: PlayerId; who: PlayerId; cardId: string; ability: string; picks?: string[][]; n?: number; cardIds?: string[] };

/** Siphon: gain `n` Focus, and the other player loses as much, or all they have. With Bloodtithe, what they can't lose in Focus, they lose in life. */
export function siphonFocus(draft: GameState, player: PlayerId, n: number) {
  const me = draft.players[player];
  const enemy = draft.players[other(player)];
  const lost = Math.min(n, enemy.focus);
  enemy.focus -= lost;
  me.focus += n;
  const use = tallyOf(draft, player);
  use.siphoned = (use.siphoned ?? 0) + 1;
  pushLog(draft, player, `${me.name} Siphons ${n}: gains ${n} Focus (${me.focus}), ${enemy.name} loses ${lost} (${enemy.focus})`);
  const lord = lordOf(draft, player);
  if (lost < n && lord?.isFlipped && lord.name.startsWith('Mirexa')) {
    enemy.health = Math.max(0, enemy.health - (n - lost));
    pushLog(draft, player, `Bloodtithe: ${enemy.name} loses ${n - lost} life (${enemy.health})`);
  }
}

export { affinityOf, isCreature, isType };
