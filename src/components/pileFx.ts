// What a card does as it reaches the Dustrealm or the Banished pile. Both
// fly in (usePileFlights.tsx), take on their realm's look on the way and land
// with their own effect (a smaller one, for all but the last of several):
//
//  - Dustrealm: the card drains to sepia-grey as it goes and crumbles on
//    landing — motes of dust lift off it and scatter, and a low cloud puffs
//    out from under the pile; the colour seeps back into the card.
//  - Banished: the card goes cold and pale, and on landing a rift spins shut
//    over the pile, drawing sparks inward; the card flickers back.
//
// The effects are loose elements on <body> (the pile column clips), removed
// on a timer — animation events wait for a rendered frame, timers don't.

interface PileFx {
  /** A coloured glow on its shadow while it flies. */
  tint: string;
  /** The look it takes on: the same filters at no effect, and at full. */
  tone: [string, string];
  onLand: (target: HTMLElement, full: boolean) => void;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** A burst of motes around a point, each with its own path (see .pile-fx-mote in index.css). */
function spawn(className: string, rect: DOMRect, build: (fx: HTMLElement) => void, lifeMs: number) {
  const fx = document.createElement('div');
  fx.className = `pile-fx ${className}`;
  Object.assign(fx.style, { left: `${rect.left + rect.width / 2}px`, top: `${rect.top + rect.height / 2}px` });
  build(fx);
  document.body.appendChild(fx);
  window.setTimeout(() => fx.remove(), lifeMs);
}

function mote(fx: HTMLElement, v: Record<string, string>) {
  const m = document.createElement('i');
  m.className = 'pile-fx-mote';
  Object.entries(v).forEach(([k, val]) => m.style.setProperty(k, val));
  fx.appendChild(m);
}

function crumble(target: HTMLElement, full: boolean) {
  const r = target.getBoundingClientRect();
  // The colour seeps back as the dust clears.
  target.animate(
    [
      { filter: 'grayscale(0.8) sepia(0.3) brightness(1.08)' },
      { filter: 'grayscale(0) sepia(0) brightness(1)' },
    ],
    { duration: 900, easing: 'ease-out' },
  );
  spawn(
    'pile-fx-dust',
    r,
    (fx) => {
      const cloud = document.createElement('span');
      cloud.className = 'pile-fx-cloud';
      cloud.style.setProperty('--w', `${r.width * 1.5}px`);
      fx.appendChild(cloud);
      for (let i = 0; i < (full ? 26 : 9); i++) {
        // From anywhere on the card (more of them low down), drifting up and outward.
        const x0 = rand(-0.45, 0.45) * r.width;
        const y0 = Math.pow(Math.random(), 0.7) * r.height * 0.95 - r.height * 0.45;
        mote(fx, {
          '--x0': `${x0}px`,
          '--y0': `${y0}px`,
          '--x1': `${x0 * 1.5 + rand(-26, 26)}px`,
          '--y1': `${y0 - rand(26, 70)}px`,
          '--sz': `${rand(2.5, 6.5)}px`,
          '--d': `${rand(0.75, 1.35)}s`,
          '--dl': `${rand(0, 0.18)}s`,
        });
      }
    },
    1700,
  );
}

function banish(target: HTMLElement, full: boolean) {
  const r = target.getBoundingClientRect();
  // A flicker back into being, cold and bright at first.
  target.animate(
    [
      { opacity: 0.25, filter: 'brightness(1.9) saturate(0.4)', offset: 0 },
      { opacity: 0.85, filter: 'brightness(1.3) saturate(0.7)', offset: 0.3 },
      { opacity: 0.5, filter: 'brightness(1.5) saturate(0.6)', offset: 0.45 },
      { opacity: 1, filter: 'brightness(1) saturate(1)', offset: 1 },
    ],
    { duration: 700, easing: 'ease-out' },
  );
  spawn(
    'pile-fx-void',
    r,
    (fx) => {
      fx.style.setProperty('--ring', `${Math.max(r.width, r.height) * 1.15}px`);
      ['pile-fx-rift', 'pile-fx-rift pile-fx-rift-inner', 'pile-fx-flash'].forEach((c) => {
        const el = document.createElement('span');
        el.className = c;
        fx.appendChild(el);
      });
      for (let i = 0; i < (full ? 18 : 6); i++) {
        // From a ring around the pile, pulled in to its centre.
        const a = rand(0, Math.PI * 2);
        const d = rand(0.6, 0.95) * Math.max(r.width, r.height);
        mote(fx, {
          '--x0': `${Math.cos(a) * d}px`,
          '--y0': `${Math.sin(a) * d}px`,
          '--x1': `${Math.cos(a) * rand(0, 8)}px`,
          '--y1': `${Math.sin(a) * rand(0, 8)}px`,
          '--sz': `${rand(2.5, 5)}px`,
          '--d': `${rand(0.45, 0.7)}s`,
          '--dl': `${rand(0, 0.12)}s`,
        });
      }
    },
    1200,
  );
}

/** The flight and landing for a card arriving on a pile, or none (the deck). */
export function pileArrivalFx(zone: 'deck' | 'dustrealm' | 'banished'): PileFx | undefined {
  if (zone === 'dustrealm') {
    return {
      tint: 'drop-shadow(0 0 10px rgba(205, 185, 150, 0.35))',
      tone: ['grayscale(0) sepia(0)', 'grayscale(0.8) sepia(0.3)'],
      onLand: crumble,
    };
  }
  if (zone === 'banished') {
    return {
      tint: 'drop-shadow(0 0 14px rgba(130, 200, 255, 0.6))',
      tone: ['saturate(1) hue-rotate(0deg)', 'saturate(0.45) hue-rotate(-14deg)'],
      onLand: banish,
    };
  }
  return undefined;
}
