import { setDispatchGate, useGameStore } from '../engine/store';
import type { ActionInput } from '../engine/actions';
import { LINES, type LineId } from './lines';
import { sounds } from './sounds';
import type { CardInstance, GameState, PlayerId, ZoneName } from '../engine/types';

// Runs the tutorial's script (script.ts): shows a bubble and waits for Next,
// asks for a move and waits for that move, or makes a move itself — the
// opponent's plays, and the bookkeeping a player would do by hand (damage,
// counters, Ascension).
//
// While it runs, every move goes through gate(): only what the current step
// asks for is let through. Anything else is refused and the bubble nudges.

export interface Bubble {
  id: number;
  /** Which of Curasais's lines this is (lines.ts), for the voice. */
  line: LineId;
  title?: string;
  /** **Double asterisks** mark a game term. */
  text: string;
  /** CSS selectors of what to light up; the first one is what the bubble points at. */
  lit: string[];
  /** The gesture to show. */
  hint?: { kind: 'drag'; from: string; to: string } | { kind: 'tap'; at: string };
  /** The button's label; absent when the bubble is waiting for a move. */
  next?: string;
}

/** A number that floats up off a card or a counter: damage, a bonus. */
export interface Pop {
  id: number;
  at: string;
  text: string;
  tone: 'hurt' | 'boost';
}

/** A move the player is being asked to make. */
export interface Want {
  match: (a: ActionInput) => boolean;
  /** What happens instead of the move itself (a click standing for an attack, say). */
  as?: ActionInput[];
  /** What it sounds like, when the board doesn't already say so. */
  sound?: () => void;
  /** Lit while this move is still to be made. */
  lit: string[];
}

interface Stage {
  show: (b: Bubble | null) => void;
  nudge: () => void;
  pop: (p: Pop) => void;
}

/** Thrown out of any wait once the tutorial has been left, to end the script. */
export class Stopped extends Error {}

const OFF_BOARD = new Set<ZoneName>(['hand', 'deck', 'dustrealm', 'banished', 'nexusLord']);

export const card = (id: string) => `.board-root .card-view[data-card-id="${id}"]`;
export const area = (p: PlayerId, inner: string) => `.player-area[data-player="${p}"] ${inner}`;

export class Director {
  private stopped = false;
  /** True while the script itself is dispatching. */
  private byMe = false;
  private wants: Want[] = [];
  private settle: (() => void) | null = null;
  private cancel = new Set<(e: Error) => void>();
  private bubble: Bubble | null = null;
  private ids = 0;
  private stage: Stage;

  constructor(stage: Stage) {
    this.stage = stage;
    setDispatchGate((a) => this.gate(a));
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    setDispatchGate(null);
    this.stage.show(null);
    this.cancel.forEach((c) => c(new Stopped()));
    this.cancel.clear();
  }

  get state(): GameState {
    const s = useGameStore.getState().state;
    if (!s || this.stopped) throw new Stopped();
    return s;
  }

  cards(where: (c: CardInstance) => boolean): CardInstance[] {
    return Object.values(this.state.cards)
      .filter(where)
      .sort((a, b) => a.zoneIndex - b.zoneIndex);
  }

  /** Waits, unless the tutorial is left first. */
  private hold<T>(start: (resolve: (v: T) => void) => void): Promise<T> {
    if (this.stopped) return Promise.reject(new Stopped());
    return new Promise<T>((resolve, reject) => {
      this.cancel.add(reject);
      start((v) => {
        this.cancel.delete(reject);
        resolve(v);
      });
    });
  }

  wait(ms: number) {
    return this.hold<void>((done) => void window.setTimeout(done, ms));
  }

  /** Moves of the script's own. */
  do(...actions: ActionInput[]) {
    if (this.stopped) throw new Stopped();
    const was = this.byMe;
    this.byMe = true;
    try {
      actions.forEach((a) => useGameStore.getState().dispatch(a));
    } finally {
      this.byMe = was;
    }
  }

  pop(at: string, text: string, tone: Pop['tone']) {
    this.stage.pop({ id: ++this.ids, at, text, tone });
  }

  private show(b: Omit<Bubble, 'id'> | null) {
    this.bubble = b && { ...b, id: ++this.ids };
    this.stage.show(this.bubble);
  }

  /** Explains something; the player reads on with the button. */
  async say(line: LineId, o: { title?: string; lit?: string[]; next?: string } = {}) {
    this.show({ line, text: LINES[line], title: o.title, lit: o.lit ?? [], next: o.next ?? 'Next' });
    await this.hold<void>((done) => {
      this.settle = done;
    });
    this.show(null);
  }

  /** The bubble's button. */
  next() {
    if (!this.bubble?.next) return;
    const done = this.settle;
    this.settle = null;
    done?.();
  }

  /** Asks for one or more moves (in any order) and waits until all are made. */
  async ask(line: LineId, wants: Want | Want[], o: { title?: string; lit?: string[]; hint?: Bubble['hint'] } = {}) {
    this.wants = Array.isArray(wants) ? [...wants] : [wants];
    const litNow = () => [...this.wants.flatMap((w) => w.lit), ...(o.lit ?? [])];
    this.show({ line, text: LINES[line], title: o.title, lit: litNow(), hint: o.hint ?? { kind: 'tap', at: litNow()[0] } });
    await this.hold<void>((done) => {
      this.settle = () => {
        if (this.wants.length === 0) {
          this.settle = null;
          done();
        } else if (this.bubble) {
          // One of several done: the rest stay lit, under the same bubble.
          this.bubble = { ...this.bubble, lit: litNow(), hint: { kind: 'tap', at: litNow()[0] } };
          this.stage.show(this.bubble);
        }
      };
    });
    this.show(null);
  }

  private gate(a: ActionInput): boolean {
    if (this.byMe || this.stopped) return true;
    const i = this.wants.findIndex((w) => w.match(a));
    if (i < 0) {
      if (this.bubble) {
        this.stage.nudge();
        sounds.refused();
      }
      return false;
    }
    const [want] = this.wants.splice(i, 1);
    if (want.as) this.do(...want.as);
    want.sound?.();
    // Once the move has gone through.
    window.setTimeout(() => this.settle?.(), 0);
    return !want.as;
  }
}

// ---------- The moves the script asks for ----------

/** Drag a card from the hand onto the board. Any of `ids` will do, and wherever on the board it's dropped it goes to `zone`. */
export function playing(d: Director, ids: string[], zone: 'field' | 'leylineRow' | 'chants', lit: string[]): Want {
  const want: Want = {
    lit,
    match: (a) => {
      if (a.type !== 'MOVE_CARD' || !ids.includes(a.cardId) || OFF_BOARD.has(a.toZone) || d.state.cards[a.cardId]?.zone !== 'hand') return false;
      want.as = [{ type: 'MOVE_CARD', player: 'p1', cardId: a.cardId, toZone: zone, toOwner: 'p1' }];
      return true;
    },
  };
  return want;
}

/** Click a card to choose it (or point an arrow at it): nothing happens to it by itself. */
export function choosing(id: string): Want {
  return {
    lit: [card(id)],
    as: [],
    sound: sounds.chosen,
    match: (a) => (a.type === 'TAP_CARD' && a.cardId === id) || (a.type === 'CREATE_ARROW' && a.toCardId === id),
  };
}

/** Click a Nexus Lord to use its Edict (outside the tutorial a click turns it over). */
export function usingEdict(lordId: string): Want {
  return { lit: [card(lordId)], as: [], sound: sounds.chosen, match: (a) => a.type === 'FLIP_CARD' && a.cardId === lordId };
}

/** Click a creature (or point its arrow anywhere) to attack with it. */
export function attacking(id: string, enemyLord: string, steadfast = false): Want {
  return {
    lit: [card(id)],
    as: [
      ...(steadfast ? [] : [{ type: 'TAP_CARD', player: 'p1', cardId: id, exhausted: true } as const]),
      { type: 'CREATE_ARROW', player: 'p1', fromCardId: id, toCardId: enemyLord },
    ],
    sound: sounds.attack,
    match: (a) => (a.type === 'TAP_CARD' && a.cardId === id) || (a.type === 'CREATE_ARROW' && a.fromCardId === id),
  };
}

/** Drag a creature's arrow onto an attacker to block it. */
export function blocking(id: string, attacker: string): Want {
  return {
    lit: [card(id), card(attacker)],
    sound: sounds.block,
    match: (a) => a.type === 'CREATE_ARROW' && a.fromCardId === id && a.toCardId === attacker,
  };
}
