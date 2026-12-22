import { quietIn } from '../audio/voices';
import { fxLeft } from '../components/landFlight';
import { stageDelay } from '../components/stackFx';
import type { ActionInput } from '../engine/actions';
import { pendingView } from '../engine/pending';
import { autoLets } from '../engine/rules/flow';
import { isCardItem } from '../engine/rules/legal';
import { setDispatchGate, useGameStore } from '../engine/store';
import type { CardInstance, GameState, Pending, PlayerId } from '../engine/types';
import { useUIStore } from '../engine/uiStore';
import { LINES, type LineId } from './lines';
import type { ShowcaseId } from './Showcase';
import { sounds } from './sounds';

// Runs the tutorial's script (script.ts) on the real game: shows a bubble and
// waits for Next, asks for a move and waits for that move, or plays Khaz's.
// The rules engine does everything else, exactly as in a match.
//
// While it runs, every move the player makes goes through gate(): only what
// the current step asks for is let through. Anything else is refused and the
// bubble nudges.

export interface Hint {
  kind: 'drag' | 'tap';
  /** Selectors, of which the first that's on the board is shown: the later steps of a move come first. */
  at: string[];
  /** Where a drag goes. */
  to?: string;
}

export interface Bubble {
  id: number;
  /** Which of Curasais's lines this is (lines.ts), for the voice. None: only the light and the pointer show. */
  line?: LineId;
  title?: string;
  /** **Double asterisks** mark a game term. */
  text: string;
  /** CSS selectors of what to light up; the first one is what the bubble points at. */
  lit: string[];
  /** The gesture to show. */
  hint?: Hint;
  /** The button's label; absent when the bubble is waiting for a move. */
  next?: string;
  /** Stand back far enough to leave room for the enlarged card (PreviewPane.tsx). */
  aside?: boolean;
  /** Cards held up large, with the part that matters ringed (Showcase.tsx). */
  showcase?: ShowcaseId;
}

/** A move the player is being asked to make. */
export interface Want {
  match: (a: ActionInput) => boolean;
  /** What happens instead of the move itself (a Leyline dropped a little off its row, say). */
  as?: ActionInput[];
  /** Lit while this move is still to be made. */
  lit: string[];
  /** Where to click, the later steps first; what's lit, if it's left out. */
  at?: string[];
}

interface Stage {
  show: (b: Bubble | null) => void;
  nudge: () => void;
}

type Say = { title?: string; lit?: string[]; aside?: boolean; showcase?: ShowcaseId };

/** Thrown out of any wait once the tutorial has been left, to end the script. */
export class Stopped extends Error {}

export const card = (id: string) => `.board-root .card-view[data-card-id="${id}"]`;
export const area = (p: PlayerId, inner: string) => `.player-area[data-player="${p}"] ${inner}`;

/** Khaz takes a moment over each answer. */
const THINKS_MS = 700;
/** A Lord's line can run on: the tutorial doesn't wait longer than this for it. */
const LONGEST_LINE_MS = 5000;

const isWindow = (item: Pending | undefined) => isCardItem(item) && item.doing.kind === 'window';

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
  private unwatch: () => void;
  /** A creature on the stack that would resolve by itself waits for the script. */
  private holding = false;
  /** Combat's chances to respond are let by, unless the script is about one. */
  skipWindows = true;

  constructor(stage: Stage) {
    this.stage = stage;
    setDispatchGate((a) => this.gate(a));
    this.unwatch = useGameStore.subscribe(() => {
      if (this.skipWindows && this.myWindow()) queueMicrotask(() => this.skipWindow());
    });
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.unwatch();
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

  get top(): Pending | undefined {
    return this.state.pending?.[0];
  }

  cards(where: (c: CardInstance) => boolean): CardInstance[] {
    return Object.values(this.state.cards)
      .filter(where)
      .sort((a, b) => a.zoneIndex - b.zoneIndex);
  }

  // ---------- Waiting ----------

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

  async until(so: () => boolean) {
    while (!so()) await this.wait(100);
  }

  /** Until what just happened has finished being shown (and heard: a Lord's line). */
  async calm() {
    await this.wait(300);
    const since = performance.now();
    while (fxLeft() > 0 || stageDelay() > 0 || (quietIn() > 0 && performance.now() - since < LONGEST_LINE_MS)) await this.wait(100);
    await this.wait(150);
  }

  // ---------- The script's own moves ----------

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

  /** Keeps a creature on the stack that would otherwise resolve by itself. */
  holdStack(on: boolean) {
    this.holding = on;
  }

  /** Lets what's on top of the stack happen, as whoever is being asked. */
  letIt() {
    const { top } = this;
    if (top?.stage === 'answer') this.do({ type: 'ANSWER_ABILITY', player: top.who, item: top.id, answer: 'ok' });
  }

  /**
   * Khaz answers whatever they're asked, one thing after another, until it's
   * the player's turn to say something or nothing is waiting. `choices` are
   * the buttons Khaz presses when offered some (0 turns it down).
   */
  async khazAnswers(...choices: number[]) {
    for (;;) {
      await this.calm();
      const { top } = this;
      if (!top || top.who !== 'p2') return;
      await this.wait(THINKS_MS);
      if (top.stage === 'answer') this.letIt();
      else if (pendingView(this.state)?.options) this.do({ type: 'CHOOSE', player: 'p2', item: top.id, option: choices.shift() ?? 0 });
      else throw new Error(`The tutorial has no answer for ${top.id}.`);
    }
  }

  /** Khaz lets everything by until there's something they have to decide: it's on the stack, waiting for `khazAnswers`. */
  async khazDecides() {
    for (;;) {
      await this.calm();
      const { top } = this;
      if (!top || top.who !== 'p2' || top.stage !== 'answer') return;
      await this.wait(THINKS_MS);
      this.letIt();
    }
  }

  private myWindow() {
    const top = useGameStore.getState().state?.pending?.[0];
    return !this.stopped && top?.who === 'p1' && top.stage === 'answer' && isWindow(top);
  }

  private skipWindow() {
    if (this.skipWindows && this.myWindow()) this.letIt();
  }

  // ---------- Curasais ----------

  private show(b: Omit<Bubble, 'id'> | null) {
    this.bubble = b && { ...b, id: ++this.ids };
    this.stage.show(this.bubble);
  }

  /** Explains something; the player reads on with the button. */
  async say(line: LineId, o: Say & { next?: string } = {}) {
    this.show({ line, text: LINES[line], title: o.title, lit: o.showcase ? ['.tut-showcase'] : (o.lit ?? []), next: o.next ?? 'Next', aside: o.aside, showcase: o.showcase });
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

  /** Asks for one or more moves (in any order) and waits until all are made. With no line, only the light shows the way. */
  async ask(line: LineId | null, wants: Want | Want[], o: Say & { hint?: Hint } = {}) {
    this.wants = Array.isArray(wants) ? [...wants] : [wants];
    const litNow = () => [...new Set([...this.wants.flatMap((w) => w.lit), ...(o.lit ?? [])])];
    const hintNow = (): Hint => o.hint ?? { kind: 'tap', at: this.wants[0].at ?? this.wants[0].lit };
    this.show({ ...(line ? { line } : {}), text: line ? LINES[line] : '', title: o.title, lit: litNow(), hint: hintNow() });
    await this.hold<void>((done) => {
      this.settle = () => {
        if (this.wants.length === 0) {
          this.settle = null;
          done();
        } else if (this.bubble) {
          // One of several done: the rest stay lit, under the same bubble.
          this.bubble = { ...this.bubble, lit: litNow(), hint: hintNow() };
          this.stage.show(this.bubble);
        }
      };
    });
    this.show(null);
  }

  /**
   * Asks for something that isn't a move in the game (pointing at a card,
   * opening a menu) and waits until it's `so`. After `orElseMs`, a button
   * offers to go on without it.
   */
  async watchFor(line: LineId, so: () => boolean, o: Say & { hint: Hint; orElseMs?: number }) {
    this.wants = [];
    this.show({ line, text: LINES[line], title: o.title, lit: o.lit ?? [], hint: o.hint, aside: o.aside });
    let on = true;
    const since = performance.now();
    this.settle = () => {
      on = false;
    };
    while (on && !so()) {
      await this.wait(80);
      if (o.orElseMs && this.bubble && !this.bubble.next && performance.now() - since > o.orElseMs) {
        this.bubble = { ...this.bubble, next: 'Go on' };
        this.stage.show(this.bubble);
      }
    }
    this.settle = null;
    this.show(null);
  }

  /** True once the pointer has rested on this card for `ms`. */
  pointedAt(id: string, ms: number): () => boolean {
    let from = 0;
    return () => {
      if (useUIStore.getState().hoveredCardId !== id) from = 0;
      else from ||= performance.now();
      return from > 0 && performance.now() - from >= ms;
    };
  }

  private gate(a: ActionInput): boolean {
    if (this.byMe || this.stopped) return true;
    const i = this.wants.findIndex((w) => w.match(a));
    if (i < 0) {
      // A creature no one can answer resolving by itself (ChantsZone.tsx).
      const { state } = useGameStore.getState();
      if (a.type === 'ANSWER_ABILITY' && state && autoLets(state, state.pending?.[0])) return !this.holding;
      if (this.bubble) {
        this.stage.nudge();
        sounds.refused();
      }
      return false;
    }
    const [want] = this.wants.splice(i, 1);
    if (want.as) this.do(...want.as);
    // Once the move has gone through.
    window.setTimeout(() => this.settle?.(), 0);
    return !want.as;
  }
}

// ---------- The moves the script asks for ----------

const PROMPT = '.ability-prompt';
const LORD_MENU = '.lord-menu';
/** Combat's buttons, beside your Nexus Lord. */
const BUTTONS = '.action-slot .action-row';
const GO = '.action-slot .is-main';
/** Glowing, and not chosen yet. */
const toPick = (id: string) => `${card(id)}.is-mark-legal`;

/** Drag a Leyline from the hand. Any of `ids` will do, and wherever on the board it's dropped it goes to the Leyline Row. */
export function playingLeyline(ids: string[], row: string): Want {
  const want: Want = {
    lit: [...ids.map(card), row],
    match: (a) => {
      if (a.type !== 'MOVE_CARD' || !ids.includes(a.cardId) || (a.toZone !== 'field' && a.toZone !== 'leylineRow')) return false;
      want.as = [{ type: 'MOVE_CARD', player: 'p1', cardId: a.cardId, toZone: 'leylineRow', toOwner: 'p1' }];
      return true;
    },
  };
  return want;
}

/** Cast a card: drag it onto the board (or straight onto `target`, where it needs one). */
export const casting = (id: string, field: string, target?: string): Want => ({
  lit: [card(id), field, ...(target ? [card(target)] : [])],
  match: (a) => a.type === 'CAST' && a.cardId === id && (!a.toCardId || a.toCardId === target),
});

/** Click one of these cards, for an ability that's asking. */
export const choosing = (...ids: string[]): Want => ({
  lit: [...ids.map(card), PROMPT],
  match: (a) => a.type === 'CHOOSE' && ids.includes(a.picks?.[0]?.[0] ?? ''),
});

/** Press one of the buttons an ability offers. */
export const taking = (option: number): Want => ({
  lit: [PROMPT],
  at: [`${PROMPT} .ability-btn.is-main`],
  match: (a) => a.type === 'CHOOSE' && a.option === option,
});

/** Let what's on the stack happen, or combat carry on. */
export const letting = (): Want => ({
  lit: [PROMPT, '.stack-line', BUTTONS],
  at: [`${PROMPT} .ability-btn.is-main`, GO],
  match: (a) => a.type === 'ANSWER_ABILITY' && a.answer === 'ok' && !a.letAll,
});

/** Use a Nexus Lord's Edict: click the Lord, then the Edict. */
export const usingEdict = (lordId: string): Want => ({
  lit: [card(lordId), LORD_MENU],
  at: [`${LORD_MENU} .lord-ability.is-edict`, card(lordId)],
  match: (a) => a.type === 'LORD_ABILITY' && a.cardId === lordId && a.ability.endsWith('.edict'),
});

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Attack with exactly these: Attack, each of them, then send them in. */
export const attacking = (ids: string[], button: string, all = false): Want => ({
  lit: [...ids.map(card), PROMPT, BUTTONS, button],
  at: [
    ...(all ? [] : ids.map(toPick)),
    all ? '.action-slot .all-btn' : '.action-slot .attack-btn:not(:disabled)',
    button,
  ],
  match: (a) => a.type === 'DECLARE_ATTACKERS' && sameSet(a.attacks.map((x) => x.cardId), ids),
});

/** Block this attacker with that creature, or (with neither) nothing at all. */
export const blocking = (id?: string, attacker?: string): Want => ({
  lit: [...(id && attacker ? [card(id), card(attacker)] : []), PROMPT, BUTTONS],
  at: [...(id && attacker ? [toPick(attacker), toPick(id)] : []), GO],
  match: (a) =>
    a.type === 'DECLARE_BLOCKERS' && (id ? a.blocks.length === 1 && a.blocks[0].cardId === id && a.blocks[0].attacker === attacker : a.blocks.length === 0),
});
