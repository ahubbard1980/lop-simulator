import type { StackKind } from '../engine/types';

// The light show around the stack and combat: a source flaring as its
// ability goes off, a comet carrying it to the stack, a beam from the stack
// to what it chose as it resolves, impacts, and embers off the fallen.
//
// Everything here is a short-lived element of its own on <body>, animated
// with transform and opacity only (and brightness on a copy), so the
// compositor runs it without repainting the board beneath. Each removes
// itself when done.

/** Each kind of thing on the stack has its own light. */
export const TONE: Record<StackKind, string> = {
  spell: '186, 140, 255',
  copy: '214, 200, 255',
  trigger: '255, 196, 92',
  ability: '120, 196, 255',
  edict: '200, 150, 255',
  ultimate: '255, 104, 96',
  ascend: '255, 238, 186',
  learn: '120, 228, 206',
};

export const KIND_LABEL: Record<StackKind, string> = {
  spell: 'Chant',
  copy: 'Copy',
  trigger: 'Triggered',
  ability: 'Ability',
  edict: 'Edict',
  ultimate: 'Ultimate',
  ascend: 'Ascension',
  learn: 'Learn',
};

export interface Pt {
  x: number;
  y: number;
}

export const centreOf = (r: DOMRect): Pt => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

function layer(className: string, at: Pt, tone: string, life: number): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.style.left = `${at.x}px`;
  el.style.top = `${at.y}px`;
  el.style.setProperty('--fx', tone);
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), life);
  return el;
}

/** A card on the board, not a copy in a preview or a drag. */
export function boardEl(id: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`)).find((e) => e.closest('.player-area') && !e.closest('.drag-overlay-wrap, .pile-zone, .preview-pane, .lord-zoom'));
}

/** Its source lights up: a ring bursts from it and it brightens for a moment. */
export function flare(el: HTMLElement, tone: string, delay = 0) {
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  window.setTimeout(() => {
    const ring = layer('fx-flare', centreOf(r), tone, 900);
    ring.style.width = `${Math.max(r.width, r.height) * 0.85}px`;
    ring.style.height = ring.style.width;
  }, delay);
  el.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.65) saturate(1.2)', offset: 0.3 }, { filter: 'brightness(1)' }], { duration: 620, delay, easing: 'ease-out' });
}

/** A mote of light on a gentle arc from one place to another, with a tail of sparks. Resolves as it arrives. */
export function comet(from: Pt, to: Pt, tone: string, delay: number, ms: number): Promise<void> {
  return new Promise((done) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const d = Math.hypot(dx, dy) || 1;
    // Bow out to one side, more for a longer flight.
    const bow = Math.min(90, d * 0.22);
    const nx = (-dy / d) * bow;
    const ny = (dx / d) * bow;
    const at = (t: number) => ({ x: dx * t + nx * 4 * t * (1 - t), y: dy * t + ny * 4 * t * (1 - t) });
    const frames = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const p = at(t);
      return { transform: `translate(${p.x}px, ${p.y}px) scale(${1 + 0.35 * Math.sin(t * Math.PI)})`, offset: t };
    });
    const head = layer('fx-comet', from, tone, delay + ms + 400);
    head.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration: ms, delay, fill: 'both' });
    head.animate(frames, { duration: ms, delay, easing: 'cubic-bezier(0.45, 0, 0.25, 1)', fill: 'both' });
    // Sparks shed along the way, each fading where it fell.
    for (let i = 1; i <= 7; i += 1) {
      const t = i / 8;
      const p = at(t);
      const spark = layer('fx-spark', { x: from.x + p.x, y: from.y + p.y }, tone, delay + ms + 700);
      spark.animate(
        [
          { opacity: 0, transform: 'scale(0.4)' },
          { opacity: 0.9, transform: 'scale(1)', offset: 0.15 },
          { opacity: 0, transform: `translate(${(Math.random() - 0.5) * 16}px, ${8 + Math.random() * 10}px) scale(0.3)` },
        ],
        { duration: 520, delay: delay + ms * t * 0.92, easing: 'ease-out', fill: 'both' },
      );
    }
    window.setTimeout(done, delay + ms);
  });
}

/** Lands on the stack: pops in out of a burst of its own light. */
export function landOn(el: HTMLElement, tone: string, delay: number) {
  el.animate(
    [
      { opacity: 0, transform: 'scale(0.55)', filter: 'brightness(2.4)' },
      { opacity: 1, transform: 'scale(1.07)', filter: 'brightness(1.7)', offset: 0.45 },
      { opacity: 1, transform: 'scale(1)', filter: 'brightness(1)' },
    ],
    { duration: 460, delay, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'backwards' },
  );
  window.setTimeout(() => {
    const r = el.getBoundingClientRect();
    if (r.width) layer('fx-land', centreOf(r), tone, 900);
  }, delay);
}

/** Leaves the stack: brightens, swells and dissolves. `el` is a copy; it's removed. */
// ---------- One thing at a time ----------

let stageFree = 0;
/** How long from now the stack's next showing can start: after whatever is still playing (never more than a few seconds behind). */
export function stageDelay(): number {
  const now = performance.now();
  return Math.min(Math.max(0, stageFree - now), 4000);
}
/** The stage is taken until `ms` from now. */
export function stageUntil(ms: number) {
  stageFree = Math.max(stageFree, performance.now() + ms);
}

export function dissolve(el: HTMLElement, delay: number) {
  const a = el.animate(
    [
      { opacity: 1, transform: 'scale(1)', filter: 'brightness(1) blur(0px)' },
      { opacity: 1, transform: 'scale(1.06)', filter: 'brightness(2) blur(0px)', offset: 0.35 },
      { opacity: 0, transform: 'scale(1.16) translateY(-8px)', filter: 'brightness(2.6) blur(5px)' },
    ],
    { duration: 680, delay, easing: 'ease-in', fill: 'both' },
  );
  a.onfinish = () => el.remove();
  // In a tab in the background it never finishes.
  window.setTimeout(() => el.remove(), delay + 900);
}

let beamLayer: SVGSVGElement | null = null;
function beams(): SVGSVGElement {
  if (beamLayer?.isConnected) return beamLayer;
  beamLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  beamLayer.setAttribute('class', 'fx-beams');
  document.body.appendChild(beamLayer);
  return beamLayer;
}

/** A beam of light from the stack to what it chose, ending in a ring on it. */
export function beam(from: Pt, to: Pt, tone: string, delay: number) {
  window.setTimeout(() => {
    const svg = beams();
    const ns = 'http://www.w3.org/2000/svg';
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const d = Math.hypot(dx, dy) || 1;
    const bow = Math.min(60, d * 0.15);
    const c = { x: from.x + dx / 2 - (dy / d) * bow, y: from.y + dy / 2 + (dx / d) * bow };
    const g = document.createElementNS(ns, 'g');
    g.style.setProperty('--fx', tone);
    const shape = `M ${from.x} ${from.y} Q ${c.x} ${c.y} ${to.x} ${to.y}`;
    for (const cls of ['fx-beam-glow', 'fx-beam-core']) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', shape);
      p.setAttribute('class', cls);
      g.appendChild(p);
      const len = p.getTotalLength?.() || d;
      p.style.strokeDasharray = `${len}`;
      p.animate(
        [
          { strokeDashoffset: len, opacity: 1 },
          { strokeDashoffset: 0, opacity: 1, offset: 0.45 },
          { strokeDashoffset: -len, opacity: 0 },
        ],
        { duration: 720, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'both' },
      );
    }
    svg.appendChild(g);
    window.setTimeout(() => g.remove(), 760);
    window.setTimeout(() => layer('fx-hit', to, tone, 800), 300);
  }, delay);
}

/** Where a blow lands: a shockwave and shards flying out. */
export function impact(at: Pt, tone: string, n: number, big: boolean) {
  const ring = layer('fx-impact', at, tone, 700);
  if (big) ring.classList.add('is-big');
  if (!n) return;
  const shards = Math.min(14, 6 + n * 2);
  for (let i = 0; i < shards; i += 1) {
    const angle = (i / shards) * Math.PI * 2 + Math.random() * 0.5;
    const reach = (big ? 90 : 56) + Math.random() * 40;
    const s = layer('fx-shard', at, tone, 800);
    s.style.rotate = `${(angle * 180) / Math.PI}deg`;
    s.animate(
      [
        { opacity: 1, transform: 'translateX(0) scaleX(1.4)' },
        { opacity: 0, transform: `translateX(${reach}px) scaleX(0.3)` },
      ],
      { duration: 420 + Math.random() * 220, easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)', fill: 'both' },
    );
  }
}

/** The fallen burn away: embers lifting off where the card was. */
export function embers(r: DOMRect, delay: number) {
  const n = 18;
  for (let i = 0; i < n; i += 1) {
    const at = { x: r.left + r.width * (0.1 + 0.8 * Math.random()), y: r.top + r.height * (0.25 + 0.7 * Math.random()) };
    const e = layer('fx-ember', at, '255, 150, 70', delay + 1600);
    e.animate(
      [
        { opacity: 0, transform: 'translate(0, 0) scale(0.6)' },
        { opacity: 1, transform: `translate(${(Math.random() - 0.5) * 10}px, -10px) scale(1)`, offset: 0.2 },
        { opacity: 0, transform: `translate(${(Math.random() - 0.5) * 50}px, ${-60 - Math.random() * 70}px) scale(0.3)` },
      ],
      { duration: 900 + Math.random() * 500, delay: delay + Math.random() * 260, easing: 'cubic-bezier(0.2, 0.6, 0.4, 1)', fill: 'both' },
    );
  }
}

/** A short ring of the given colour, for things declared (attackers, blockers). */
export function pulse(el: HTMLElement, tone: string, delay = 0) {
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  window.setTimeout(() => {
    const ring = layer('fx-declare', centreOf(r), tone, 900);
    ring.style.width = `${r.width + 26}px`;
    ring.style.height = `${r.height + 26}px`;
  }, delay);
}
