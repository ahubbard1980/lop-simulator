import { useEffect } from 'react';
import { movedForward, watchGame } from '../engine/store';
import { useMultiplayerStore } from '../net/multiplayerStore';
import type { Blow, GameState, PlayerId, Resolved } from '../engine/types';
import { freshBlows } from '../engine/rules/steps';
import { safely } from '../report';
import { useUIStore } from '../engine/uiStore';
import { playSfx, preloadSfx, SFX, type Sfx } from '../audio/sfx';
import { holdFx, holdPileArrivals, prefersReducedMotion, startPileFlight } from './landFlight';
import { boardEl, centreOf, embers, impact, pulse, stageDelay, stageUntil } from './stackFx';
import { showResolved } from './ChantsZone';
import { numbersOf, statTones, useShown, type Numbers } from './shown';
import { statsOf } from '../engine/stats';
import { affinityOf } from '../engine/creatureTypes';
import { AFFINITY_COLORS, type Affinity } from '../data/affinities';

/** The light of a blow, and of attacking and blocking. */
const BLOW = '255, 120, 70';
const GUARD = '120, 190, 255';
const ATTACK = '255, 90, 60';
/** …and of a creature growing. */
const GROWS = '255, 214, 120';

// Combat damage, seen: each creature drives into what it's hitting, the
// numbers come up where they land, and what was destroyed stays until the
// blow has fallen. Each attack is its own moment: the attacker lifts — the
// bigger it is, the higher — and slams down into what it's hitting, its
// blockers meeting it as it lands, one attack after another in quick
// succession. Swiftstrike plays first; what it set off resolves, seen on the
// stack; then everyone else. Life totals and creatures' numbers keep pace
// (shown.ts).
//
// The rules have already dealt it all by the time this hears (the store tells
// its subscribers before React draws again), so the cards are copied where
// they stand and it's the copies that fight.

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const easeOut = (x: number) => 1 - (1 - clamp(x)) ** 3;
const smooth = (x: number) => {
  const v = clamp(x);
  return v * v * (3 - 2 * v);
};
/** A smooth curve through [ms, value, slope per ms] points, each slope carried through its point. */
function curve(ms: number, keys: [number, number, number][]): number {
  if (ms <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i += 1) {
    const [t1, v1, m1] = keys[i];
    if (ms > t1) continue;
    const [t0, v0, m0] = keys[i - 1];
    const h = t1 - t0 || 1;
    const q = (ms - t0) / h;
    const q2 = q * q;
    const q3 = q2 * q;
    return (2 * q3 - 3 * q2 + 1) * v0 + (q3 - 2 * q2 + q) * h * m0 + (-2 * q3 + 3 * q2) * v1 + (q3 - q2) * h * m1;
  }
  return keys[keys.length - 1][1];
}

/** A frame every this many ms: the motion is drawn here, not left to the browser's easing between a few poses. */
const FRAME_MS = 16;
const sampled = (total: number, at: (ms: number) => Keyframe): Keyframe[] => {
  const n = Math.max(2, Math.ceil(total / FRAME_MS));
  return Array.from({ length: n + 1 }, (_, i) => ({ ...at((i / n) * total), offset: i / n }));
};

/** A charging card's pose: how far along the blow, a tremble, how high, how big, tipped, turned, glowing. */
interface Pose {
  p: number;
  /** Off to one side of the blow's line. */
  l: number;
  jx: number;
  jy: number;
  z: number;
  s: number;
  /** Squashed and stretched along its length by its speed. */
  sx: number;
  sy: number;
  tilt: number;
  rz: number;
  glow: number;
}

/**
 * The sound of one blow landing: the three hits take turns, carrying on from
 * one fight to the next, each at a slightly different pitch, so a run of attacks
 * never sounds like one clip on repeat.
 */
let lastHit = Math.floor(Math.random() * 3);
function hitSound() {
  const hits: Sfx[] = [SFX.attackHit, SFX.attackHit2, SFX.attackHit3];
  lastHit = (lastHit + 1) % hits.length;
  const hit = hits[lastHit];
  return { ...hit, rate: (hit.rate ?? 1) * (0.93 + Math.random() * 0.14) };
}

/** A creature's affinity, as light: "r, g, b". */
function toneOf(state: GameState | null, id: string): string {
  const card = state?.cards[id];
  const hex = (card && AFFINITY_COLORS[affinityOf(card) as Affinity]?.border) || '';
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return BLOW;
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

const cardEl = (id: string) => Array.from(document.querySelectorAll<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`)).find((e) => e.closest('.player-area') && !e.closest('.drag-overlay-wrap, .pile-zone'));

interface Fighter {
  at: DOMRect;
  ghost: HTMLElement;
  id: string;
  falls: boolean;
  /** How it's turned where it stands (on its side once it has attacked). */
  turn: number;
  /** How it should be turned once it's home: an attacker may have only just become exhausted. */
  endTurn: number;
  /** How big it's drawn. */
  k: number;
  /** Its affinity's light. */
  tone: string;
}

function copyOf(id: string, falls: boolean, tone: string, was: boolean | undefined, now: boolean | undefined): Fighter | null {
  const el = cardEl(id);
  if (!el) return null;
  const at = el.getBoundingClientRect();
  const ghost = document.createElement('div');
  ghost.className = 'combat-ghost';
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  // How big it's drawn, its row's shrink-to-fit included; it may be on its side.
  const k = Math.max(at.width, at.height) / Math.max(w, h) || 1;
  Object.assign(ghost.style, { left: `${at.left + at.width / 2 - w / 2}px`, top: `${at.top + at.height / 2 - h / 2}px`, width: `${w}px`, height: `${h}px` });
  const face = el.cloneNode(true) as HTMLElement;
  face.classList.remove('card-land', 'is-mark-legal', 'is-mark-picked', 'is-mark-target');
  face.removeAttribute('data-card-id');
  const turn = /rotate\((-?[\d.]+)deg\)/.exec(el.style.transform)?.[1] ?? '0';
  Object.assign(face.style, { position: 'absolute', inset: '0', margin: '0', transition: 'none', visibility: 'visible', transform: `scale(${k}) rotate(${turn}deg)` });
  ghost.appendChild(face);
  // The board may not have drawn it exhausted yet (when nothing could block, the
  // blows land with the attack itself): it turns as it comes home instead.
  const shown = Number(turn);
  const endTurn = was === undefined || now === undefined ? shown : shown + (now ? 90 : 0) - (was ? 90 : 0);
  return { at, ghost, id, falls, turn: shown, endTurn, k, tone };
}

function number(x: number, y: number, n: number, at: number, big: boolean) {
  const el = document.createElement('div');
  el.className = `combat-number${n ? '' : ' is-none'}${big ? ' is-big' : ''}`;
  el.textContent = n ? `−${n}` : '0';
  Object.assign(el.style, { left: `${x}px`, top: `${y}px` });
  document.body.appendChild(el);
  el.animate(
    [
      { opacity: 0, transform: 'translate(-50%, -20%) scale(0.5)', offset: 0 },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1.25)', offset: 0.14 },
      { opacity: 1, transform: 'translate(-50%, -60%) scale(1)', offset: 0.55 },
      { opacity: 0, transform: 'translate(-50%, -130%) scale(0.95)', offset: 1 },
    ],
    { duration: 1150, delay: at, easing: 'ease-out', fill: 'both' },
  );
  window.setTimeout(() => el.remove(), at + 1250);
}

/** How big a creature is, 0 (a 2/1) to 1 (a 9/9 or more): it sets how high it lifts and how hard it lands. */
function sizeOf(state: GameState | null, id: string): number {
  const card = state?.cards[id];
  const s = card && statsOf(state, card);
  if (!s) return 0.3;
  return Math.min(1, Math.max(0, (s.attack + s.defense - 3) / 13));
}

/** One attacker's moment: it and whoever it fights, the blows they trade. */
interface Exchange {
  hits: Blow['hits'];
}

/**
 * Groups a damage step's blows by the attack they belong to (an attacker, the
 * blockers it met, the Lord it reached), in the order the attacks were made.
 */
function exchangesOf(blow: Blow, order: string[]): Exchange[] {
  const keyOf = (h: Blow['hits'][number]) => (order.includes(h.from) ? h.from : order.includes(h.to) ? h.to : h.from);
  const groups = new Map<string, Exchange>();
  blow.hits.forEach((h) => {
    const k = keyOf(h);
    if (!groups.has(k)) groups.set(k, { hits: [] });
    groups.get(k)!.hits.push(h);
  });
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([, e]) => e);
}

/** Each attacker in turn: the next rises as the one before comes down, so only one is in the air. */
const STAGGER_MS = 380;
const RISE_EARLY = 0.25;
/** Lifted and drawn back, then down into the blow; held a beat on contact, then home. */
const windMs = (t: number) => 520 + 260 * t;
const slamMs = (t: number) => 180 + 50 * t;
const HOLD_MS = 70;
const backMs = (t: number) => 520 + 110 * t;

/** A copy's attack and defense, as they stand at this point in the fight. */
function restat(ghost: HTMLElement, state: GameState, id: string, line: string | null | undefined) {
  const card = state.cards[id];
  if (!card || !line) return;
  const { attack, defense } = statTones(card, line);
  (
    [
      ['.is-attack', attack],
      ['.is-defense', defense],
    ] as const
  ).forEach(([which, { n, tone }]) =>
    ghost.querySelectorAll<HTMLElement>(`.live-stat${which}`).forEach((el) => {
      el.classList.remove('is-up', 'is-down');
      if (tone) el.classList.add(tone);
      const b = el.querySelector('b');
      if (b) b.textContent = String(n);
    }),
  );
}

/** When the fight being shown is over, and which one it is: a newer one takes the numbers over. */
let busyUntil = 0;
let showing = 0;

/** What resolved between two points of the game. */
const resolvedSince = (was: GameState | null, now: GameState): Resolved[] => {
  const seen = new Set(was?.resolved?.map((r) => r.id));
  return now.resolved?.filter((r) => !seen.has(r.id)) ?? [];
};

/** What has just resolved takes effect this long before its showing ends, and the next blows wind up from then. */
const TAKES_EFFECT_MS = 370;
/** From the last of one step's blows to what it set off going on the stack. */
const THEN_MS = 420;

function play(steps: ReturnType<typeof freshBlows>, before: GameState | null, after: GameState, defender: PlayerId) {
  const blows = steps.map((s) => s.blow);
  const from = Math.max(stageDelay(), busyUntil - performance.now(), 0);
  const alive = (id: string) => after.cards[id]?.zone === 'field';
  const fighters = new Map<string, Fighter>();
  const join = (id: string) => {
    if (!id || fighters.has(id)) return fighters.get(id);
    // A Lord takes the blow where it stands.
    if (after.cards[id]?.zone === 'nexusLord') return undefined;
    const f = copyOf(id, !alive(id), toneOf(before ?? after, id), before?.cards[id]?.exhausted, after.cards[id]?.exhausted);
    if (f) fighters.set(id, f);
    return f;
  };
  blows.forEach((b) => b.hits.forEach((h) => [h.from, h.to].forEach(join)));
  if (!fighters.size) {
    const all = resolvedSince(before, after);
    if (all.length) showResolved(all, after);
    return;
  }

  const order = (steps[0].before.combat ?? before?.combat)?.attacks.map((a) => a.cardId) ?? [];
  const size = new Map<string, number>();
  fighters.forEach((_, id) => size.set(id, sizeOf(before ?? after, id)));
  const bs = parseFloat(getComputedStyle(document.querySelector('.board-root') ?? document.body).getPropertyValue('--bs')) || boardScaleOf(fighters);

  const shade = document.createElement('div');
  shade.className = 'combat-ghosts';
  fighters.forEach((f) => shade.appendChild(f.ghost));
  document.body.appendChild(shade);

  // The cards themselves step aside for their copies.
  const hidden: HTMLElement[] = [];
  // Once they're back, they stay back: in a tab sent to the background the
  // frame that hides them can come after the timer that shows them again.
  let over = false;
  const hide = () =>
    !over &&
    fighters.forEach((f) => {
      const el = f.falls ? undefined : cardEl(f.id);
      if (!el) return;
      el.style.visibility = 'hidden';
      hidden.push(el);
    });
  window.requestAnimationFrame(hide);
  // One still showing gives the cards back as it ends: they step aside again.
  if (from > 0) window.setTimeout(hide, from);

  const centre = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const lordPanel = () => document.querySelector<HTMLElement>(`.player-area[data-player="${defender}"] .nexus-lord-panel`);
  const where = (id: string): DOMRect | undefined => fighters.get(id)?.at ?? (id ? cardEl(id) : lordPanel())?.getBoundingClientRect();
  /** How far a card reaches along a direction from its centre (it may be on its side). */
  const extent = (r: DOMRect, ux: number, uy: number) => (Math.abs(ux) * r.width + Math.abs(uy) * r.height) / 2;
  /** When each card was last struck or struck, and how hard the blow that felled it came. */
  const lastAt = new Map<string, number>();

  /**
   * A charge, drawn frame by frame: it crouches, rises toward the viewer — the
   * bigger it is, the higher — swinging round to face its target, leaning
   * back and drawing away, hangs a beat trembling, then drives down into
   * what it's hitting head first, afterimages streaming behind it in its
   * affinity's light. It stops dead on contact, rebounds a touch and arcs
   * home, settling as it lands. One that dies there stays where it fell, to
   * burn. Its shadow stays on the ground below it, to show how high it is.
   */
  const charge = (f: Fighter, to: DOMRect, impactAt: number, t: number, mode: 'lead' | 'meet') => {
    const a = centre(f.at);
    const b = centre(to);
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / d;
    const uy = (b.y - a.y) / d;
    // Turned to face it, head first: its top points along the blow, the short way round.
    const aim = ((((Math.atan2(ux, -uy) * 180) / Math.PI - f.turn) % 360) + 540) % 360 - 180;
    const head = Math.max(f.at.width, f.at.height) / 2;
    // Into it, overlapping its edge — or, meeting an attacker, a short step out to brace.
    const touch = Math.max(0, d - (head + extent(to, ux, uy)) * 0.74);
    const reach = mode === 'meet' ? Math.min(touch * 0.5, d * 0.16) : touch;
    const k = mode === 'meet' ? 0.45 : 1;
    const W = windMs(t) * (mode === 'meet' ? 0.7 : 1);
    const S = slamMs(t);
    const H = HOLD_MS;
    const falls = f.falls && (lastAt.get(f.id) ?? 0) <= impactAt;
    const B = falls ? 0 : backMs(t);
    const total = W + S + H + B;
    const start = impactAt - S - W;
    const lift = (20 + 50 * t) * bs * k;
    const pull = (48 + 50 * t) * bs * k;
    const up = 1 + (0.1 + 0.24 * t) * k;
    const lean = (24 + 16 * t) * k;
    const tip = (10 + 12 * t) * k;
    const rebound = (8 + 10 * t) * bs * k;
    const shake = 1.1 * bs * (0.6 + t);
    // It swings out to one side as it rears and comes in on a curve, twisted
    // the same way, like a blade drawn back over the shoulder.
    const side = aim >= 0 ? 1 : -1;
    const cock = side * (8 + 8 * t) * k;
    const sway = pull * 0.6;

    // The path itself: smooth curves through a few poses, its speed carried
    // from one into the next, so it never stops dead until it hits.
    const g = W * 0.14;
    const r = W * 0.7;
    const C = W + S;
    const E = C + H;
    const along = (ms: number) =>
      ms < E ? curve(ms, [[0, 0, 0], [g, pull * 0.1, 0], [r, -pull * 0.88, -(pull * 0.12) / (W - r)], [W, -pull, 0], [C, reach, ((reach + pull) / S) * 1.9]]) : curve(ms, [[E, reach, 0], [E + B * 0.28, reach * 0.8 - rebound, -reach / B], [E + B, 0, 0]]);
    const aside = (ms: number) =>
      ms < E ? curve(ms, [[0, 0, 0], [g, 0, 0], [r, sway * side, (sway * 0.15 * side) / (W - r)], [W, sway * 1.1 * side, 0], [C, 0, ((-sway * 1.1 * side) / S) * 1.6]]) : curve(ms, [[E, 0, 0], [E + B * 0.5, -sway * 0.45 * side, 0], [E + B, 0, 0]]);
    const high = (ms: number) =>
      ms < E ? curve(ms, [[0, 0, 0], [g, -1.5 * bs, 0], [r, lift, (lift * 0.08) / (W - r)], [W, lift * 1.08, 0], [C, 0, ((-lift * 1.08) / S) * 1.7]]) : curve(ms, [[E, 0, 0], [E + B * 0.45, lift * 0.42, 0], [E + B, 0, 0]]);
    // Where it means to face and how it means to lean; springs carry it there,
    // a beat behind, overshooting and settling, so it moves like a body.
    // Home turned the way it now stands: exhausted, if it has only just become so.
    const settle = f.endTurn - f.turn;
    const faceTo = (ms: number) => (ms < g ? 0 : ms < W ? (aim + cock) * smooth((ms - g) / (r - g)) + cock * 0.15 * smooth((ms - r) / (W - r)) : ms < E + B * 0.12 ? aim : settle);
    const leanTo = (ms: number) => (ms < g ? tip * 0.35 : ms < W ? lerp(tip * 0.35, -lean, smooth((ms - g) / (r - g))) - lean * 0.12 * smooth((ms - r) / (W - r)) : ms < E ? tip : ms < E + B * 0.5 ? -lean * 0.3 : 0);
    const glowAt = (ms: number) => (ms < W ? 0.15 + 0.7 * smooth(ms / W) : ms < E ? 1 : 1 - easeOut((ms - E) / (B * 0.75)));
    const DT = 4;
    const table: Pose[] = [];
    let rz = 0;
    let rzv = 0;
    let tl = 0;
    let tlv = 0;
    const spring = (x: number, v: number, to: number, hz: number, damp: number) => {
      const w = 2 * Math.PI * hz;
      const a = w * w * (to - x) - 2 * damp * w * v;
      const nv = v + a * (DT / 1000);
      return [x + nv * (DT / 1000), nv];
    };
    for (let at = 0; at <= total + DT; at += DT) {
      // One that dies on contact stays there.
      const ms = B ? at : Math.min(at, E);
      [rz, rzv] = spring(rz, rzv, faceTo(ms), ms < W ? 3.2 : 5.5, 0.5);
      [tl, tlv] = spring(tl, tlv, leanTo(ms), ms < W ? 3 : 5, 0.42);
      // Leaning into the curve it's on, and drawn out by its own speed.
      const lv = (aside(ms + DT) - aside(ms - DT)) / (2 * DT);
      const pv = (along(ms + DT) - along(ms - DT)) / (2 * DT);
      const bank = Math.max(-14, Math.min(14, lv * 140)) * (ms < E ? 1 : 0.6);
      const stretch = ms > W && ms < C ? Math.min(1, Math.abs(pv) / 1.6) * 0.1 * k : 0;
      const z = high(ms);
      const cocked = ms > r && ms < W ? smooth((ms - r) / (W - r)) : 0;
      // Home again, everything eased to rest so the card under it takes over without a jump.
      const rest = B && ms > E + B * 0.8 ? smooth((ms - E - B * 0.8) / (B * 0.2)) : 0;
      const squash = ms < g ? 0.04 * Math.sin((Math.PI * ms) / g) : ms >= C && ms < E ? 0.05 * (1 - (ms - C) / H) : 0;
      table.push({
        p: along(ms),
        l: aside(ms),
        jx: Math.sin(ms * 0.11) * shake * cocked,
        jy: Math.cos(ms * 0.137) * shake * 0.7 * cocked,
        z,
        s: 1 + (up - 1) * clamp(z / (lift || 1)) - squash,
        sx: 1 - stretch * 0.45,
        sy: 1 + stretch,
        tilt: tl * (1 - rest),
        rz: lerp(rz - bank, settle, rest),
        glow: glowAt(ms),
      });
    }
    const still: Pose = { p: 0, l: 0, jx: 0, jy: 0, z: 0, s: 1, sx: 1, sy: 1, tilt: 0, rz: 0, glow: 0 };
    const pose = (ms: number): Pose => (ms <= 0 ? still : table[Math.min(table.length - 1, Math.round(ms / DT))]);
    const axis = `${-uy}, ${ux}, 0`;
    const px = (o: Pose) => ux * o.p - uy * o.l;
    const py = (o: Pose) => uy * o.p + ux * o.l;
    const place = (o: Pose) => `perspective(${1100 * bs}px) translate(${px(o) + o.jx}px, ${py(o) + o.jy - o.z * 0.35}px) rotate3d(${axis}, ${o.tilt}deg) rotate(${o.rz}deg) scale(${o.s * o.sx}, ${o.s * o.sy})`;
    // Held where it ends (home, turned as it now stands) until every attack is done and the real card takes over.
    const opts = { duration: total, delay: start, fill: 'forwards' as const };

    f.ghost.style.zIndex = mode === 'lead' ? '3' : '2';
    f.ghost.animate(sampled(total, (ms) => ({ transform: place(pose(ms)) })), opts);
    // Its affinity's light about it, brightest as it lands.
    const aura = document.createElement('div');
    aura.className = 'combat-aura';
    Object.assign(aura.style, { transform: `scale(${f.k}) rotate(${f.turn}deg)` });
    aura.style.setProperty('--fx', f.tone);
    f.ghost.insertBefore(aura, f.ghost.firstChild);
    aura.animate(sampled(total, (ms) => ({ opacity: pose(ms).glow * k })), opts);
    // Its shadow, left on the ground: further off, softer and fainter the higher it goes.
    const shadow = document.createElement('div');
    shadow.className = 'combat-shadow';
    Object.assign(shadow.style, { left: f.ghost.style.left, top: f.ghost.style.top, width: f.ghost.style.width, height: f.ghost.style.height });
    shade.insertBefore(shadow, shade.firstChild);
    shadow.animate(
      sampled(total, (ms) => {
        const o = pose(ms);
        return { opacity: Math.min(0.6, o.z / (22 * bs)), transform: `translate(${px(o) + o.z * 0.12}px, ${py(o) + o.z * 0.3}px) rotate(${f.turn + o.rz}deg) scale(${f.k * o.s * (1 + o.z / (260 * bs))})` };
      }),
      opts,
    );
    // Afterimages streaming behind it as it comes down.
    if (mode === 'lead')
      [
        [34, 0.34],
        [68, 0.17],
      ].forEach(([lag, alpha]) => {
        const echo = document.createElement('div');
        echo.className = 'combat-echo';
        Object.assign(echo.style, { left: f.ghost.style.left, top: f.ghost.style.top, width: f.ghost.style.width, height: f.ghost.style.height });
        const face = f.ghost.lastElementChild?.cloneNode(true);
        if (!face) return;
        echo.appendChild(face);
        shade.insertBefore(echo, f.ghost);
        const span = W + S + H;
        echo.animate(
          sampled(span, (ms) => {
            const seen = ms < W + lag ? 0 : ms <= W + S ? clamp((ms - W - lag) / 40) : 1 - clamp((ms - W - S) / 60);
            return { opacity: alpha * seen, transform: place(pose(ms - lag)) };
          }),
          { duration: span, delay: start, fill: 'none' },
        );
      });
    return { start, end: impactAt + H + B };
  };

  // Each card's last blow, given or taken: one that dies burns away after it.
  let clock = from;
  let last = 0;
  const plan: { blow: Blow; exchanges: Exchange[] }[] = blows.map((blow) => ({ blow, exchanges: exchangesOf(blow, order) }));
  const times: number[][] = [];

  // The board's numbers, held at what has been shown so far.
  const run = ++showing;
  const final = numbersOf(after);
  let shown: Numbers = numbersOf(before ?? steps[0].before);
  const say = (next: Numbers) => {
    if (run !== showing) return;
    shown = next;
    useShown.setState({ now: next, final });
    fighters.forEach((f, id) => restat(f.ghost, after, id, next.lines[id]));
  };
  const sayAt = (ms: number, next: () => Numbers) => window.setTimeout(() => say(next()), ms);
  say(shown);
  /** What resolved here, one after another on the stack; then it has taken effect, and whoever grew glows. */
  const resolves = (items: Resolved[], then: GameState) => {
    const end = showResolved(items, then, clock);
    const to = numbersOf(then);
    window.setTimeout(() => {
      if (run !== showing) return;
      let n = 0;
      Object.entries(to.lines).forEach(([id, line]) => {
        const [a, d] = line?.split('/').map(Number) ?? [];
        const [wasA, wasD] = shown.lines[id]?.split('/').map(Number) ?? [];
        if (!(a > wasA || d > wasD)) return;
        const el = fighters.get(id)?.ghost ?? boardEl(id);
        if (el) pulse(el, GROWS, n++ * 50);
      });
      say(to);
    }, end - TAKES_EFFECT_MS);
    clock = end - TAKES_EFFECT_MS + 70;
  };

  plan.forEach(({ exchanges }, r) => {
    // What was set off before these blows: by attacking, or by the blows before them.
    const first = resolvedSince(r ? steps[r - 1].after : before, steps[r].before);
    if (first.length) {
      if (r) clock += THEN_MS - 180;
      resolves(first, steps[r].before);
    } else sayAt(clock, () => numbersOf(steps[r].before));
    const roundStart = clock;
    let prev = -Infinity;
    let end = roundStart;
    times[r] = exchanges.map((ex, i) => {
      const t = Math.max(...ex.hits.map((h) => size.get(h.from) ?? 0.3));
      const impactAt = Math.max(roundStart + windMs(t) + slamMs(t), prev + Math.max(STAGGER_MS, windMs(t) * (1 - RISE_EARLY) + slamMs(t)));
      prev = impactAt;
      end = Math.max(end, impactAt + HOLD_MS + backMs(t));
      ex.hits.forEach((h) => [h.from, h.to].forEach((id) => id && lastAt.set(id, Math.max(lastAt.get(id) ?? 0, impactAt))));
      // Landing, it counts: who it hit shows the damage, the enemy's life falls by it.
      sayAt(impactAt, () => {
        const then = numbersOf(steps[r].after);
        if (i === exchanges.length - 1) return then;
        const lines = { ...shown.lines };
        ex.hits.forEach((h) => h.to in lines && (lines[h.to] = then.lines[h.to] ?? lines[h.to]));
        const dealt = ex.hits.filter((h) => !h.to || after.cards[h.to]?.zone === 'nexusLord').reduce((n, h) => n + h.n, 0);
        return { health: { ...shown.health, [defender]: Math.max(0, shown.health[defender] - dealt) }, lines };
      });
      return impactAt;
    });
    // The next step (after Swiftstrike, everyone else) winds up as this one heads home.
    clock = prev + HOLD_MS + 180;
    last = Math.max(last, end);
  });
  // And what the last of them set off.
  const rest = resolvedSince(steps.at(-1)!.after, after);
  stageUntil(clock);
  if (rest.length) {
    clock += THEN_MS - 180;
    resolves(rest, after);
  }
  const total = last + 160;
  busyUntil = performance.now() + last;
  window.setTimeout(() => run === showing && useShown.setState({ now: null, final: null }), Math.max(total, clock));
  holdPileArrivals(total - 120);
  holdFx(total + 950);

  plan.forEach(({ exchanges }, r) =>
    exchanges.forEach((ex, i) => {
      const impactAt = times[r][i];
      // Who drives in: the attacker; anyone hitting it back meets it as it lands. A blocker striking first (Swiftstrike) charges on its own.
      const strikers = [...new Set(ex.hits.map((h) => h.from))].filter((id) => fighters.has(id));
      const lead = strikers.filter((id) => order.includes(id));
      const leaders = lead.length ? lead : strikers;
      const t = Math.max(0, ...leaders.map((id) => size.get(id) ?? 0.3));
      strikers.forEach((id) => {
        const h = ex.hits.find((x) => x.from === id)!;
        const to = where(h.to);
        if (to) charge(fighters.get(id)!, to, impactAt, size.get(id) ?? 0.3, leaders.includes(id) ? 'lead' : 'meet');
      });

      // Where the blows land.
      const landed = new Map<string, { n: number; from: string }>();
      ex.hits.forEach((h) => {
        const was = landed.get(h.to);
        landed.set(h.to, { n: (was?.n ?? 0) + h.n, from: was?.from ?? h.from });
      });
      landed.forEach(({ n, from: by }, id) => {
        const at = where(id);
        if (!at) return;
        const isLord = !fighters.has(id);
        const c = centre(at);
        const hitter = size.get(by) ?? 0.3;
        number(c.x, c.y, n, impactAt, isLord);
        const tone = fighters.get(by)?.tone ?? BLOW;
        window.setTimeout(() => {
          impact(c, tone, n, isLord || hitter > 0.6);
          if (n) slash(c, fighters.get(by) ? centre(fighters.get(by)!.at) : null, tone, hitter, bs);
        }, impactAt);
        const fromAt = fighters.get(by)?.at;
        const from = fromAt ? centre(fromAt) : null;
        // Knocked back along the blow, harder the more it hurt and the bigger what hit it.
        const push = from && n ? Math.min(34, (8 + n * 3) * (0.75 + 0.7 * hitter)) * bs : 0;
        const d = from ? Math.hypot(c.x - from.x, c.y - from.y) || 1 : 1;
        const kx = from ? ((c.x - from.x) / d) * push : 0;
        const ky = from ? ((c.y - from.y) / d) * push : 0;
        const ghost = fighters.get(id)?.ghost;
        const falls = fighters.get(id)?.falls && (lastAt.get(id) ?? 0) <= impactAt;
        // Thrown back on a spring and twisted by the blow, the way it came from; the fallen stay thrown.
        const twist = from && n ? (3 + 7 * hitter) * (Math.random() < 0.5 ? 1 : -1) : 0;
        const RECOIL = 620;
        ghost?.animate(
          sampled(RECOIL, (ms) => {
            const w = falls ? 1 - Math.exp(-ms / 55) : Math.exp(-ms / 115) * Math.cos(ms * 0.019);
            const r = falls ? twist * 0.7 * (1 - Math.exp(-ms / 70)) : twist * Math.exp(-ms / 140) * Math.sin(ms * 0.028 + 0.4);
            return { translate: `${kx * w}px ${ky * w}px`, rotate: `${r}deg` };
          }),
          { duration: RECOIL, delay: impactAt, fill: falls ? 'forwards' : 'none' },
        );
        ghost?.lastElementChild?.animate([{ filter: 'brightness(1)' }, { filter: n ? 'brightness(2.1) saturate(0.6)' : 'brightness(1.3)' }, { filter: 'brightness(1)' }], { duration: 260, delay: impactAt });
        // A Lord shudders where it stands, harder under a bigger blow.
        if (isLord && n) {
          const q = 0.8 + 0.9 * hitter;
          lordPanel()?.animate(
            [{ translate: '0 0' }, { translate: `${-7 * q}px ${2 * q}px` }, { translate: `${6 * q}px ${-2 * q}px` }, { translate: `${-4 * q}px ${q}px` }, { translate: `${2 * q}px 0` }, { translate: '0 0' }],
            { duration: 380, delay: impactAt, easing: 'ease-out' },
          );
        }
      });
      // A big one shakes the whole board as it lands.
      if (t > 0.35) {
        const q = (2 + 7 * (t - 0.35)) * bs;
        const shake = [{ translate: '0 0' }, { translate: `${-q}px ${q * 0.6}px` }, { translate: `${q * 0.8}px ${-q * 0.5}px` }, { translate: `${-q * 0.4}px ${q * 0.3}px` }, { translate: '0 0' }];
        document.querySelector<HTMLElement>('.board-play-surface')?.animate(shake, { duration: 320, delay: impactAt, easing: 'ease-out' });
        shade.animate(shake, { duration: 320, delay: impactAt, easing: 'ease-out' });
      }
      // The blow landing, creature or Lord.
      const struck = ex.hits.find((h) => leaders.includes(h.from)) ?? ex.hits[0];
      window.setTimeout(() => playSfx(hitSound(), struck && where(struck.to)), impactAt);
    }),
  );

  // The fallen flare, char and burn away into embers, each just after its last blow.
  let burning = 0;
  fighters.forEach((f) => {
    if (!f.falls) return;
    const when = (lastAt.get(f.id) ?? total) + 260;
    // Burned away, it goes to its pile from there (usePileFlights.tsx).
    startPileFlight(f.id, when + 760, { place: () => f.ghost.getBoundingClientRect() });
    window.setTimeout(() => {
      if (burning++ < 2) playSfx(SFX.creatureDies, f.ghost);
      embers(f.ghost.getBoundingClientRect(), 120);
      f.ghost.querySelector('.combat-aura')?.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 420, fill: 'forwards' });
      f.ghost.lastElementChild?.animate(
        [
          { filter: 'brightness(1) sepia(0)', opacity: 1, scale: '1' },
          { filter: 'brightness(2.2) sepia(0.6)', opacity: 1, scale: '1.03', offset: 0.18 },
          { filter: 'brightness(0.45) sepia(1) saturate(2.4) hue-rotate(-18deg)', opacity: 0.85, scale: '1', offset: 0.55 },
          { filter: 'brightness(0.1) sepia(1)', opacity: 0, scale: '0.94' },
        ],
        { duration: 980, easing: 'ease-in', fill: 'forwards' },
      );
    }, when);
  });

  // Combat over, the survivors stand down on the way home: the fire or steel
  // ring and the tag fade off the copy, so the card that takes over matches it.
  const fighting = new Set(after.combat?.attacks.flatMap((a) => [a.cardId, ...a.blockers]) ?? []);
  fighters.forEach((f) => {
    if (f.falls || fighting.has(f.id)) return;
    window.setTimeout(() => {
      const face = f.ghost.lastElementChild as HTMLElement | null;
      face?.classList.remove('is-attacking', 'is-blocking');
      face?.querySelectorAll<HTMLElement>('.card-fight-tag').forEach((tag) => tag.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, fill: 'forwards' }));
    }, (lastAt.get(f.id) ?? total) + HOLD_MS + 160);
  });

  window.setTimeout(() => {
    over = true;
    hidden.forEach((el) => (el.style.visibility = ''));
    fighters.forEach((f) => !f.falls && f.ghost.remove());
  }, total - 90);
  const lastBurn = Math.max(total, ...[...fighters.values()].filter((f) => f.falls).map((f) => (lastAt.get(f.id) ?? total) + 260));
  window.setTimeout(() => shade.remove(), lastBurn + 1100);
}

/** A blade's stroke of light across what was hit, crossways to the blow. */
function slash(at: { x: number; y: number }, from: { x: number; y: number } | null, tone: string, hitter: number, bs: number) {
  const el = document.createElement('div');
  el.className = 'fx-slash';
  el.style.setProperty('--fx', tone);
  const across = from ? (Math.atan2(at.y - from.y, at.x - from.x) * 180) / Math.PI + 90 : -35;
  const angle = across + (Math.random() * 40 - 20);
  const len = (120 + 110 * hitter) * bs;
  Object.assign(el.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${len}px` });
  document.body.appendChild(el);
  el.animate(
    [
      { transform: `translate(-50%, -50%) rotate(${angle}deg) scaleX(0)`, opacity: 1, offset: 0 },
      { transform: `translate(-50%, -50%) rotate(${angle}deg) scaleX(1)`, opacity: 1, offset: 0.25 },
      { transform: `translate(-50%, -50%) rotate(${angle}deg) scaleX(1.08) scaleY(0.4)`, opacity: 0, offset: 1 },
    ],
    { duration: 300, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'both' },
  );
  window.setTimeout(() => el.remove(), 340);
}

/** The board's scale, from how big a fighter is drawn, when the page doesn't say. */
function boardScaleOf(fighters: Map<string, Fighter>): number {
  const f = fighters.values().next().value;
  return f ? Math.max(0.5, Math.min(1.5, Math.min(f.at.width, f.at.height) / 160)) : 1;
}

/** Attackers surge toward what they attack; blockers brace toward their attacker. */
function declared(state: GameState, prev: GameState | null) {
  const now = state.combat;
  if (!now) return;
  const was = prev?.combat?.id === now.id ? prev.combat : undefined;
  const target = (from: HTMLElement, to: HTMLElement | null | undefined) => {
    const a = centreOf(from.getBoundingClientRect());
    const b = to ? centreOf(to.getBoundingClientRect()) : null;
    if (!b) return { x: 0, y: 0 };
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
  };
  // A surge toward what it's going for and back, drawn smoothly; it leaves
  // the card's size to the card, which is easing into its own (picked, sideways).
  const lunge = (el: HTMLElement, dir: { x: number; y: number }, reach: number, delay: number) => {
    const SURGE = 900;
    el.animate(
      sampled(SURGE, (ms) => {
        const d = curve(ms, [[0, 0, 0], [SURGE * 0.16, -reach * 0.18, 0], [SURGE * 0.46, reach, 0], [SURGE, 0, 0]]);
        return { translate: `${dir.x * d}px ${dir.y * d}px` };
      }),
      { duration: SURGE, delay },
    );
  };
  if (!was?.attacks.length && now.attacks.length) {
    const enemyLord = document.querySelector<HTMLElement>(`.player-area[data-player="${now.player === 'p1' ? 'p2' : 'p1'}"] .nexus-lord-panel`);
    now.attacks.forEach((a, i) => {
      const el = cardEl(a.cardId);
      if (!el) return;
      const dir = target(el, a.prey ? cardEl(a.prey) : enemyLord);
      lunge(el, dir, 26, i * 140);
      pulse(el, ATTACK, i * 140);
    });
    playSfx(SFX.attackDeclare);
  }
  const blockedBefore = new Set(was?.attacks.flatMap((a) => a.blockers) ?? []);
  let n = 0;
  let guard: HTMLElement | null = null;
  now.attacks.forEach((a) =>
    a.blockers.forEach((b) => {
      if (blockedBefore.has(b)) return;
      const el = cardEl(b);
      if (!el) return;
      guard ??= el;
      lunge(el, target(el, cardEl(a.cardId)), 16, n * 90);
      pulse(el, GUARD, n++ * 90);
    }),
  );
  if (n) playSfx(SFX.blockBrace, guard);
}

export function CombatFx() {
  useEffect(() => {
    [SFX.attackHit, SFX.attackHit2, SFX.attackHit3, SFX.attackReady, SFX.marchStep, SFX.attackDeclare, SFX.blockBrace, SFX.creatureDies].forEach(preloadSfx);
    const declarations = watchGame('combat declared', (st, prev) => {
      if (!st.state?.combat || st.state.combat === prev.state?.combat || !movedForward(st, prev) || document.hidden) return;
      const net = useMultiplayerStore.getState();
      if ((net.mySeat !== null && !net.synced) || prefersReducedMotion()) return;
      // After the board has drawn the declaration (an attacker turns as it exhausts).
      const s = st.state;
      const p = prev.state;
      window.requestAnimationFrame(safely('combat declared', () => declared(s, p)));
    });
    const blows = watchGame('combat blows', (st, prev) => {
      // In a tab in the background nothing is drawn, and nobody is watching.
      if (!st.state || !movedForward(st, prev) || document.hidden) return;
      const fresh = freshBlows(prev.state, st.state);
      if (!fresh.length) return;
      // A client catching up on the log after a refresh replays it unseen.
      const net = useMultiplayerStore.getState();
      if ((net.mySeat !== null && !net.synced) || prefersReducedMotion()) return;
      useUIStore.getState().setHoveredCard(null);
      const attacker = (fresh[0].before.combat ?? prev.state?.combat)?.player ?? st.state.actionHolder;
      play(fresh, prev.state, st.state, attacker === 'p1' ? 'p2' : 'p1');
    });
    return () => {
      declarations();
      blows();
      showing += 1;
      useShown.setState({ now: null, final: null });
    };
  }, []);
  return null;
}
