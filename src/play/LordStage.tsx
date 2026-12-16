import { useEffect, useRef } from 'react';
import type { Lord } from './lords';

// The painting behind the setup screen, and the embers drifting over it.

const LEAVE_MS = 720;

export function LordStage({ lord, moving }: { lord: Lord; moving: boolean }) {
  return (
    <div className="pl-stage" aria-hidden="true">
      <Scenes lord={lord} />
      <div className="pl-mist" />
      <Embers tint={lord.tint} moving={moving} />
    </div>
  );
}

/**
 * Cross-fades from one Lord's painting to the next. The next one is loaded
 * first and only then put on stage, and a slow one that has been overtaken by
 * another pick is dropped — so clicking through quickly never shows a stale
 * painting. The pictures are handled directly, since the one leaving has to
 * outlive the state that put it there.
 */
function Scenes({ lord }: { lord: Lord }) {
  const holder = useRef<HTMLDivElement>(null);
  const src = lord.art ?? lord.card.imageUrl;

  useEffect(() => {
    const box = holder.current;
    if (!box || !src) return;
    const shown = box.querySelector('.pl-seen');
    if (shown?.getAttribute('src') === src) return;
    let overtaken = false;
    const img = new Image();
    img.alt = '';
    img.className = `pl-scene${lord.look.wide ? ' pl-wide' : ''}${lord.art ? '' : ' pl-scene-card'}`;
    img.style.setProperty('--pl-focal', `${lord.look.focal}%`);
    img.style.setProperty('--pl-head', `${lord.look.head ?? 25}%`);
    img.onload = () => {
      if (overtaken) return;
      box.append(img);
      void img.offsetWidth; // start from transparent, so it fades
      img.classList.add('pl-seen');
      for (const old of [...box.children]) {
        if (old === img) continue;
        old.classList.remove('pl-seen');
        window.setTimeout(() => old.remove(), LEAVE_MS);
      }
    };
    img.src = src;
    return () => {
      overtaken = true;
    };
  }, [src, lord]);

  return <div id="pl-scenes" ref={holder} />;
}

const DOTS = Array.from({ length: 69 }, () => ({
  x: Math.random(),
  y: Math.random(),
  speed: 0.016 + 0.044 * Math.random(),
  r: 0.5 + Math.random() * 1.35,
  phase: Math.random() * Math.PI * 2,
}));

function Embers({ tint, moving }: { tint: string; moving: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const colour = useRef(tint);
  useEffect(() => {
    colour.current = tint;
  }, [tint]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !moving) return;
    let raf = 0;
    let last = 0;
    let t = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 30) return;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w !== canvas.width || h !== canvas.height) {
        canvas.width = w;
        canvas.height = h;
      }
      t += Math.min(0.056, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = colour.current;
      ctx.shadowColor = colour.current;
      ctx.shadowBlur = 7;
      for (const d of DOTS) {
        const y = 1 - ((d.y + t * d.speed) % 1);
        const x = 0.18 + 0.55 * d.x + 0.022 * Math.sin(t * 0.5 + d.phase);
        ctx.globalAlpha = Math.max(0, 0.3 + 0.49 * Math.cos(d.phase + t * 0.91)) * Math.sin(y * Math.PI);
        ctx.beginPath();
        ctx.arc(x * w, y * h, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    // A hidden tab gets no frames from requestAnimationFrame, so it rests by itself.
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [moving]);

  return <canvas id="pl-fire" ref={ref} />;
}
