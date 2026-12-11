import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { SFX, playSfx, preloadSfx } from '../audio/sfx';
import { useGameStore } from '../engine/store';
import type { PlayerId } from '../engine/types';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { DraggableCard } from './DraggableCard';
import { DroppableZone } from './DroppableZone';
import { zoneDropId } from './dnd';
import { currentSource, flyCardIn, prefersReducedMotion, type Source } from './landFlight';

interface ChantsZoneProps {
  viewer: PlayerId;
}

const STACK_STEP = 25;
/** The violet glow a Chant carries while it flies in. */
const CHANT_TINT = 'drop-shadow(0 0 14px rgba(186, 140, 255, 0.6))';

/**
 * A Chant settling onto the stack: a sigil ring opens under it and it
 * flashes violet. It flies in like any card played (flyCardIn — lifted,
 * drifting right, growing a little, then gliding into its slot), just
 * aglow, and onto this column rather than the board.
 */
function landOnStack(target: HTMLElement) {
  const to = target.getBoundingClientRect();
  const ring = document.createElement('div');
  ring.className = 'chant-land-ring';
  Object.assign(ring.style, { left: `${to.left + to.width / 2}px`, top: `${to.top + to.height / 2}px` });
  document.body.appendChild(ring);
  window.setTimeout(() => ring.remove(), 800);
  target.animate(
    [
      { boxShadow: '0 0 0 2px rgba(246, 226, 166, 0.95), 0 0 26px 8px rgba(186, 140, 255, 0.75)', offset: 0 },
      { boxShadow: '0 0 0 0 rgba(246, 226, 166, 0), 0 0 0 0 rgba(186, 140, 255, 0)', offset: 1 },
    ],
    { duration: 700, easing: 'ease-out' },
  );
}

// A shared LIFO stack for Rituals/Interrupts, sitting between the two player
// halves — either player can drop a Chant here, and each new one lands on
// top, letting players "respond" before the stack resolves top-down.

/** A faint magic circle turning slowly behind the stack. */
function ChantSigil() {
  return (
    <svg className="chants-sigil" viewBox="-50 -50 100 100" aria-hidden="true">
      <g className="chants-sigil-outer">
        <circle r="46" />
        <circle r="41" className="chants-sigil-dash" />
        {Array.from({ length: 12 }, (_, i) => (
          <path key={i} d="M 0 -46 L 0 -41" transform={`rotate(${i * 30})`} />
        ))}
      </g>
      <g className="chants-sigil-inner">
        <circle r="28" />
        <path d="M 0 -28 L 24.2 14 L -24.2 14 Z M 0 28 L -24.2 -14 L 24.2 -14 Z" />
        <circle r="9" />
      </g>
    </svg>
  );
}

export function ChantsZone({ viewer }: ChantsZoneProps) {
  const allCards = useGameStore((s) => s.state?.cards);
  const stack = useMemo(() => {
    if (!allCards) return [];
    return Object.values(allCards)
      .filter((c) => c.zone === 'chants')
      .sort((a, b) => a.zoneIndex - b.zoneIndex);
  }, [allCards]);

  // Arrivals: the store notifies subscribers synchronously, before React
  // re-renders, so the card's old element (or the drag ghost) is still on
  // screen here — note where each newcomer is coming from. However it was
  // played (dragged, from the menu, or by the opponent), it sparkles.
  const sources = useRef(new Map<string, Source>());
  useEffect(() => {
    preloadSfx(SFX.chantPlay);
    preloadSfx(SFX.cardLand);
  }, []);
  useEffect(
    () =>
      useGameStore.subscribe((st, prev) => {
        const cur = st.state?.cards;
        const old = prev.state?.cards;
        if (!cur || !old || cur === old) return;
        // A client catching up on the log after a refresh replays moves
        // nobody is watching happen.
        const net = useMultiplayerStore.getState();
        if (net.mySeat !== null && !net.synced) return;
        let played = false;
        Object.values(cur).forEach((c) => {
          if (c.zone !== 'chants' || !old[c.id] || old[c.id].zone === 'chants') return;
          played = true;
          const src = currentSource(c.id, '.chants-column');
          if (src) sources.current.set(c.id, src);
        });
        if (played) playSfx(SFX.chantPlay);
      }),
    [],
  );

  const pileRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (sources.current.size === 0) return;
    const pending = new Map(sources.current);
    sources.current.clear();
    if (prefersReducedMotion()) return;
    let n = 0;
    pending.forEach((from, id) => {
      const el = pileRef.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`);
      const target = el?.closest<HTMLElement>('.chants-card') ?? el;
      if (target) flyCardIn(target, from, n++ * 90, { tint: CHANT_TINT, onLand: landOnStack, thump: true });
    });
  }, [stack]);

  return (
    <div className={`chants-column${stack.length ? ' has-chants' : ''}`}>
      <div className="chants-header">
        <span className="chants-rule" />
        <span className="chants-label">Chants</span>
        <span className="chants-rule chants-rule-r" />
      </div>
      <div className="chants-hint">
        {stack.length ? (
          <>
            <span className="chants-count">{stack.length}</span> stacked · newest first
          </>
        ) : (
          'Newest resolves first'
        )}
      </div>
      <DroppableZone id={zoneDropId('shared', 'chants')} className="chants-zone">
        <ChantSigil />
        <div ref={pileRef} className="chants-pile" style={{ height: 161 + Math.max(0, stack.length - 1) * STACK_STEP }}>
          {stack.length === 0 && (
            <div className="chants-empty">
              <span className="chants-empty-corner chants-empty-tl" />
              <span className="chants-empty-corner chants-empty-tr" />
              <span className="chants-empty-corner chants-empty-bl" />
              <span className="chants-empty-corner chants-empty-br" />
              <svg className="chants-empty-glyph" viewBox="-20 -20 40 40" aria-hidden="true">
                <circle r="15" />
                <circle r="10.5" className="chants-empty-glyph-dash" />
                <path d="M 0 -15 L 13 7.5 L -13 7.5 Z M 0 15 L -13 -7.5 L 13 -7.5 Z" />
              </svg>
              <span>Play a Ritual or Interrupt here</span>
            </div>
          )}
          {stack.length > 1 && (
            // The resolve order: a thread down the stack's left edge with a
            // numbered node on each card — 1 (the newest, at the bottom of
            // the pile) resolves first.
            <span className="chants-spine" style={{ top: 9, height: (stack.length - 1) * STACK_STEP }} aria-hidden="true" />
          )}
          {stack.length > 1 &&
            stack.map((card, i) => (
              <span
                key={`order-${card.id}`}
                className={`chants-order${i === stack.length - 1 ? ' chants-order-next' : ''}`}
                style={{ top: i * STACK_STEP + 2 }}
                title={i === stack.length - 1 ? 'Resolves next' : undefined}
              >
                {stack.length - i}
              </span>
            ))}
          {stack.map((card, i) => (
            <DraggableCard
              key={card.id}
              card={card}
              size="md"
              className="chants-card"
              style={{ position: 'absolute', top: i * STACK_STEP, left: 0, zIndex: i }}
              viewer={viewer}
              arrowButton
            />
          ))}
        </div>
      </DroppableZone>
    </div>
  );
}
