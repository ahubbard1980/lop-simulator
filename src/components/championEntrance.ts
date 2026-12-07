import { ASCEND_COLORS, ascendKind } from './ascendPalette';
import { BURST_MIXES, drawParticle, makeBurstParticle, type BurstParticle } from './ascendParticles';
import { prefersReducedMotion, screenTilt } from './landFlight';

// A Champion landing on the field (landFlight.ts hands it over once the card
// has settled in its slot): a flare in its affinity's colour —
//   the card flashes bright with a glow round its edge,
//   a ring the shape of the card rolls outward and thins away,
//   and a burst of that affinity's particles (ascendParticles.ts — the same
//   ones an ascended Lord fills its half of the board with) is flung off its
//   edges, slows, drifts the way that kind drifts, and fades.
// About two seconds, all on a throwaway overlay over the card, then gone.

const TOTAL_MS = 2000;

export function playChampionEntrance(target: HTMLElement, affinity: string | undefined) {
  if (prefersReducedMotion() || !target.isConnected) return;
  const kind = ascendKind(affinity);
  const glow = kind ? ASCEND_COLORS[kind].glow : '#e8c977';

  // The card as it sits on screen: its centre, its drawn size, and its turn
  // (creatures come in exhausted, the opponent's read upside down).
  const r = target.getBoundingClientRect();
  const w0 = target.offsetWidth;
  const h0 = target.offsetHeight;
  if (!r.width || !w0 || !h0) return;
  const turn = screenTilt(target);
  const rad = (turn * Math.PI) / 180;
  const a = r.width / (w0 * Math.abs(Math.cos(rad)) + h0 * Math.abs(Math.sin(rad))) || 1;
  const cw = w0 * a;
  const ch = h0 * a;
  const size = Math.max(cw, ch) * 2.6;
  const k = Math.max(0.6, Math.min(1.4, ch / 160));

  const root = document.createElement('div');
  root.className = `champ-entrance${kind === 'prismatic' ? ' is-prismatic' : ''}`;
  root.setAttribute('aria-hidden', 'true');
  Object.assign(root.style, {
    left: `${r.left + r.width / 2 - size / 2}px`,
    top: `${r.top + r.height / 2 - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`,
  });
  root.style.setProperty('--ascend', glow);
  const cardBox = (cls: string) => {
    const el = document.createElement('div');
    el.className = cls;
    Object.assign(el.style, { width: `${cw}px`, height: `${ch}px`, borderRadius: `${Math.round(10 * a)}px`, rotate: `${turn}deg` });
    root.appendChild(el);
    return el;
  };
  const bloom = document.createElement('div');
  bloom.className = 'champ-entrance-bloom';
  root.appendChild(bloom);
  const rim = cardBox('champ-entrance-rim');
  const ring = cardBox('champ-entrance-ring');
  const canvas = document.createElement('canvas');
  canvas.className = 'champ-entrance-canvas';
  root.appendChild(canvas);
  document.body.appendChild(root);

  const fade = { duration: TOTAL_MS, fill: 'both' as const, easing: 'ease-out' };
  bloom.animate(
    [
      { opacity: 0, transform: 'translate(-50%, -50%) scale(0.5)', offset: 0 },
      { opacity: 0.9, transform: 'translate(-50%, -50%) scale(0.85)', offset: 0.08 },
      { opacity: 0, transform: 'translate(-50%, -50%) scale(1.15)', offset: 0.6 },
      { opacity: 0, transform: 'translate(-50%, -50%) scale(1.15)', offset: 1 },
    ],
    fade,
  );
  rim.animate(
    [
      { opacity: 0, offset: 0 },
      { opacity: 1, offset: 0.06 },
      { opacity: 0.8, offset: 0.35 },
      { opacity: 0, offset: 1 },
    ],
    fade,
  );
  ring.animate(
    [
      { opacity: 0, scale: '1', offset: 0 },
      { opacity: 1, scale: '1.02', offset: 0.05 },
      { opacity: 0, scale: '1.45', offset: 0.45 },
      { opacity: 0, scale: '1.45', offset: 1 },
    ],
    { ...fade, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
  );
  // The card itself: a flash of its colour that ebbs back to normal.
  target.animate(
    [
      { filter: `brightness(1.55) saturate(1.2) drop-shadow(0 0 ${14 * a}px ${glow})`, offset: 0 },
      { filter: `brightness(1.1) saturate(1.05) drop-shadow(0 0 ${10 * a}px ${glow})`, offset: 0.3 },
      { filter: `brightness(1) saturate(1) drop-shadow(0 0 0px ${glow}00)`, offset: 1 },
    ],
    { duration: TOTAL_MS * 0.7, easing: 'ease-out' },
  );

  let raf = 0;
  const ctx = canvas.getContext('2d');
  if (kind && ctx) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = size / 2;
    // Most fly at once; the rest follow a beat later, trailing off the edges.
    const parts: { p: BurstParticle; wait: number }[] = BURST_MIXES[kind].flatMap((m) =>
      Array.from({ length: m.count }, (_, i) => ({
        p: makeBurstParticle(kind, m.shape, c, c, cw, ch, rad, k),
        wait: i < m.count * 0.7 ? 0 : 0.12 + Math.random() * 0.3,
      })),
    );
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      ctx.clearRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'lighter';
      const ease = Math.exp(-dt * 2.6);
      let alive = 0;
      for (const q of parts) {
        if (q.wait > 0) {
          q.wait -= dt;
          alive += 1;
          continue;
        }
        const p = q.p;
        if (p.age >= p.life) continue;
        alive += 1;
        p.age += dt;
        p.vx = p.dx + (p.vx - p.dx) * ease;
        p.vy = p.dy + (p.vy - p.dy) * ease;
        p.x += (p.vx + Math.sin(t * p.sway + p.phase) * 6 * k) * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        drawParticle(ctx, p, t);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (alive) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  }

  // A timer, not animation events: those wait for a rendered frame.
  window.setTimeout(() => {
    cancelAnimationFrame(raf);
    root.remove();
  }, TOTAL_MS + 50);
}
