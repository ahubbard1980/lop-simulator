import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';

// One half of the board in the Concentrate phase (engine/concentrate.ts):
// its Nexus Lord digging deep. Everything else in the half sinks into a
// cold dark (index.css), while behind the cards — in the Lord's own colour,
// --conc on .player-area — a rune circle turns behind the Lord, light pools
// under it and under the Leyline Row, and motes of power stream from each
// Leyline still ready to Concentrate into the Lord. Spend them all and the
// streams run dry.
//
// Two layers: one behind every card of the half (glows, sigil) and one over
// them (the streaming motes), neither taking pointer events.

interface Point {
  x: number;
  y: number;
}
interface Layout {
  /** Absent for a half with no Lord (Goldfish's empty opponent). */
  lord: (Point & { w: number; h: number }) | null;
  row: Point & { w: number; h: number };
  /** The ready Leylines: where the motes start, and a halo behind each. */
  sources: (Point & { w: number; h: number })[];
}

/** Motes in flight per half, shared out among the ready Leylines. */
const MOTES = 18;

// Fixed per-mote randomness, so a re-render doesn't reshuffle the streams.
const MOTE_SEEDS = Array.from({ length: MOTES }, (_, i) => {
  const r = (n: number) => {
    const v = Math.sin((i + 1) * 12.9898 + n * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  return { delay: r(1) * 2.6, dur: 1.9 + r(2) * 1.1, jx: r(3) - 0.5, jy: r(4) - 0.5, size: 2.5 + r(5) * 3, arc: 0.35 + r(6) * 0.5 };
});

export function ConcentrateFx() {
  const concentrating = useGameStore((s) => !!s.state?.concentrate);
  // Re-measure as Leylines are spent or readied.
  const tappedKey = useGameStore((s) => s.state?.concentrate?.tapped.join(',') ?? '');
  const cardsKey = useGameStore((s) => s.state?.cards);
  const rootRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);

  useLayoutEffect(() => {
    if (!concentrating) {
      setLayout(null);
      return;
    }
    const area = rootRef.current?.parentElement;
    if (!area) return;
    const measure = () => {
      const a = area.getBoundingClientRect();
      const rel = (r: DOMRect) => ({ x: r.left - a.left + r.width / 2, y: r.top - a.top + r.height / 2, w: r.width, h: r.height });
      const lordEl = area.querySelector('.nexus-lord-panel .lord-aura');
      const rowEl = area.querySelector('.leyline-row-zone');
      if (!rowEl) return;
      const sources = Array.from(area.querySelectorAll('.concentrate-ready')).map((el) => rel(el.getBoundingClientRect()));
      setLayout({ lord: lordEl ? rel(lordEl.getBoundingClientRect()) : null, row: rel(rowEl.getBoundingClientRect()), sources });
    };
    // After this render's classes are on the Leylines.
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(area);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [concentrating, tappedKey, cardsKey]);

  const motes = useMemo(() => {
    if (!layout?.lord || layout.sources.length === 0) return [];
    const { lord, sources } = layout;
    return MOTE_SEEDS.map((seed, i) => {
      const from = sources[i % sources.length];
      const to = { x: lord.x + seed.jx * lord.w * 0.5, y: lord.y + seed.jy * lord.h * 0.5 };
      // Keyed by index: a spent Leyline re-aims the motes rather than remounting them all.
      return { ...seed, from, to, key: String(i) };
    });
  }, [layout]);

  if (!concentrating) return <div ref={rootRef} hidden />;

  const style = layout
    ? ({
        ...(layout.lord && {
          '--lx': `${layout.lord.x}px`,
          '--ly': `${layout.lord.y}px`,
          '--lw': `${layout.lord.w}px`,
          '--lh': `${layout.lord.h}px`,
        }),
        '--rx': `${layout.row.x}px`,
        '--ry': `${layout.row.y}px`,
        '--rw': `${layout.row.w}px`,
        '--rh': `${layout.row.h}px`,
      } as React.CSSProperties)
    : undefined;

  return (
    <>
      <div ref={rootRef} className={`conc-under${layout ? ' is-placed' : ''}`} style={style} aria-hidden="true">
        <div className="conc-pool conc-pool-row" />
        {/* Glows that pulse behind the Lord and each ready Leyline (opacity only). */}
        {layout?.sources.map((p, i) => (
          <div key={i} className="conc-ley-halo" style={{ left: p.x, top: p.y, width: p.w, height: p.h }} />
        ))}
        {layout?.lord && (
          <>
            <div className="conc-pool conc-pool-lord" />
            <div className="conc-lord-halo" />
            <ConcentrateSigil className="conc-lord-sigil" />
          </>
        )}
      </div>
      <div className="conc-over" aria-hidden="true">
        {motes.map((m) => (
          <span
            key={m.key}
            className="conc-mote-x"
            style={
              {
                '--sx': `${m.from.x}px`,
                '--ex': `${m.to.x}px`,
                animationDuration: `${m.dur}s`,
                animationDelay: `${-m.delay}s`,
              } as React.CSSProperties
            }
          >
            <span
              className="conc-mote-y"
              style={
                {
                  '--sy': `${m.from.y}px`,
                  '--ey': `${m.to.y}px`,
                  '--my': `${Math.min(m.from.y, m.to.y) - Math.abs(m.from.x - m.to.x) * m.arc * 0.35}px`,
                  animationDuration: `${m.dur}s`,
                  animationDelay: `${-m.delay}s`,
                } as React.CSSProperties
              }
            >
              <span className="conc-mote" style={{ width: m.size, height: m.size, animationDuration: `${m.dur}s`, animationDelay: `${-m.delay}s` }} />
            </span>
          </span>
        ))}
      </div>
    </>
  );
}

/**
 * A rune circle: an outer ring of ticks, a band of runes turning the other
 * way, and two interlocked triangles at the heart, all in currentColor.
 *
 * Each ring is its own small SVG inside an HTML wrapper, and the wrappers
 * turn — rotating an HTML element is done by the GPU, the strokes drawn
 * once, where turning SVG groups would repaint the circle every frame.
 */
export function ConcentrateSigil({ className }: { className?: string }) {
  const runes = useMemo(() => {
    const out: string[] = [];
    const N = 18;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const cx = Math.cos(a) * 78;
      const cy = Math.sin(a) * 78;
      // A stem with one or two branches, Futhark-like, picked by index.
      const v = (i * 7) % 5;
      const rot = (a * 180) / Math.PI + 90;
      const branches = [
        'M0 -7 L0 7 M0 -3 L4 -7',
        'M0 -7 L0 7 M0 -7 L4 -3 L0 1',
        'M0 -7 L0 7 M-4 -5 L4 1',
        'M-3 -7 L0 -3 L3 -7 M0 -3 L0 7',
        'M0 -7 L0 7 M0 0 L4 4 M0 -4 L-4 0',
      ][v];
      out.push(`<path transform="translate(${cx.toFixed(2)} ${cy.toFixed(2)}) rotate(${rot.toFixed(1)})" d="${branches}" />`);
    }
    return out.join('');
  }, []);
  return (
    <span className={`conc-sigil ${className ?? ''}`} aria-hidden="true">
      <span className="conc-sigil-ring conc-sigil-ticks">
        <svg viewBox="-100 -100 200 200">
          <circle r="94" />
          <circle r="88" className="conc-sigil-dash" />
        </svg>
      </span>
      <span className="conc-sigil-ring conc-sigil-runes">
        <svg viewBox="-100 -100 200 200" dangerouslySetInnerHTML={{ __html: runes }} />
      </span>
      <span className="conc-sigil-ring conc-sigil-heart">
        <svg viewBox="-100 -100 200 200">
          <circle r="66" />
          <path d="M0 -62 L53.7 31 L-53.7 31 Z" />
          <path d="M0 62 L53.7 -31 L-53.7 -31 Z" />
          <circle r="22" />
        </svg>
      </span>
    </span>
  );
}
