import { useEffect } from 'react';
import { useGameStore } from '../engine/store';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { prefersReducedMotion } from './landFlight';

// In the Concentrate phase, each Leyline exhausted to Concentrate throws its
// Focus to its owner: a bead of light in that Lord's colour (--conc on the
// player's .player-area) lifts off the Leyline, arcs up and over, and bursts
// on their Focus counter. Fixed-position elements on <body>, above
// everything, gone when they land.

const FLIGHT_MS = 640;
const TRAIL = 5;

function flyFocus(from: DOMRect, to: DOMRect, color: string) {
  const sx = from.left + from.width / 2;
  const sy = from.top + from.height / 2;
  const ex = to.left + to.width / 2;
  const ey = to.top + to.height / 2;
  const lift = Math.max(60, Math.abs(ex - sx) * 0.25);
  const peak = Math.min(sy, ey) - lift;
  for (let i = 0; i <= TRAIL; i++) {
    const outer = document.createElement('div');
    const inner = document.createElement('div');
    outer.className = 'conc-orb-x';
    inner.className = `conc-orb${i === 0 ? ' conc-orb-head' : ''}`;
    const k = 1 - i / (TRAIL + 1);
    inner.style.setProperty('--orb', color);
    const size = (i === 0 ? 16 : 10) * k;
    inner.style.width = inner.style.height = `${size}px`;
    inner.style.margin = `${-size / 2}px 0 0 ${-size / 2}px`;
    inner.style.opacity = `${i === 0 ? 1 : 0.75 * k}`;
    outer.appendChild(inner);
    document.body.appendChild(outer);
    const delay = i * 28;
    outer.animate([{ transform: `translateX(${sx}px)` }, { transform: `translateX(${ex}px)` }], {
      duration: FLIGHT_MS,
      delay,
      easing: 'cubic-bezier(0.45, 0, 0.6, 1)',
      fill: 'both',
    });
    const fly = inner.animate(
      [
        { transform: `translateY(${sy}px) scale(0.4)`, offset: 0, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)' },
        { transform: `translateY(${peak}px) scale(1.15)`, offset: 0.45, easing: 'cubic-bezier(0.6, 0, 0.8, 0.4)' },
        { transform: `translateY(${ey}px) scale(0.8)`, offset: 1 },
      ],
      { duration: FLIGHT_MS, delay, fill: 'both' },
    );
    const done = () => outer.remove();
    fly.onfinish = done;
    fly.oncancel = done;
    window.setTimeout(done, FLIGHT_MS + delay + 200);
  }
  // The burst where it lands.
  window.setTimeout(() => {
    const ring = document.createElement('div');
    ring.className = 'conc-orb-burst';
    ring.style.setProperty('--orb', color);
    ring.style.left = `${ex}px`;
    ring.style.top = `${ey}px`;
    document.body.appendChild(ring);
    const a = ring.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.3)', opacity: 1 },
        { transform: 'translate(-50%, -50%) scale(2.6)', opacity: 0 },
      ],
      { duration: 520, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' },
    );
    a.onfinish = () => ring.remove();
    window.setTimeout(() => ring.remove(), 800);
  }, FLIGHT_MS - 30);
}

export function ConcentrateOrbs() {
  useEffect(
    () =>
      useGameStore.subscribe((s, prev) => {
        const now = s.state?.concentrate?.tapped;
        const before = prev.state?.concentrate?.tapped ?? [];
        if (!now || now === before) return;
        const net = useMultiplayerStore.getState();
        if (net.mySeat !== null && !net.synced) return;
        if (prefersReducedMotion()) return;
        now
          .filter((id) => !before.includes(id))
          .forEach((id) => {
            const owner = s.state?.cards[id]?.owner;
            const leyline = document.querySelector(`.leyline-row [data-card-id="${id}"]`);
            const area = document.querySelector<HTMLElement>(`.player-area[data-player="${owner}"]`);
            const counter = area?.querySelector('.counter-focus .counter-value') ?? area?.querySelector('.counter-focus');
            if (!leyline || !area || !counter) return;
            const color = getComputedStyle(area).getPropertyValue('--conc').trim() || '#8fcaff';
            flyFocus(leyline.getBoundingClientRect(), counter.getBoundingClientRect(), color);
          });
      }),
    [],
  );
  return null;
}
