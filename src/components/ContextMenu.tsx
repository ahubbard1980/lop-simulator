import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useUIStore, type ContextMenuItem } from '../engine/uiStore';
import { useGameStore } from '../engine/store';
import { allCounterKinds, matchCounterKinds } from '../engine/counterKinds';

const MAX_TOKENS = 20;

/** A token a card can conjure: its art, how many, and Create. */
function TokenRow({ item, onDone }: { item: ContextMenuItem; onDone: () => void }) {
  const token = item.token!;
  const [count, setCount] = useState(token.defaultCount);
  const bump = (d: number) => setCount((c) => Math.min(MAX_TOKENS, Math.max(1, c + d)));
  const create = () => {
    token.onCreate(count);
    onDone();
  };
  return (
    <div className="context-token-row">
      <button type="button" className="context-token-thumb" onClick={create} title={`Conjure ${count} × ${item.label}`}>
        {token.imageUrl ? <img src={token.imageUrl} alt="" draggable={false} /> : <span>{item.label.slice(0, 1)}</span>}
      </button>
      <div className="context-token-body">
        <div className="context-token-name">{item.label}</div>
        <div className="context-token-caption">{token.caption}</div>
        <div className="context-token-controls">
          <div className="context-token-stepper" role="group" aria-label="How many">
            <button type="button" onClick={() => bump(-1)} disabled={count <= 1} aria-label="Fewer">
              −
            </button>
            <span aria-live="polite">{count}</span>
            <button type="button" onClick={() => bump(1)} disabled={count >= MAX_TOKENS} aria-label="More">
              +
            </button>
          </div>
          <button type="button" className="context-token-create" onClick={create}>
            Create
          </button>
        </div>
      </div>
    </div>
  );
}

const NO_COUNTERS: Record<string, number> = {};

/** A card's counters: a "−  n  +" row for each it has, then every counter
 * this match's cards can make (engine/counterKinds.ts) to add with a click,
 * More… for the rest of the game's, and Custom… for anything else. The
 * menu stays open while you use it, so
 * three Frost is three clicks and you watch the count climb. */
function CounterPanel({ item }: { item: ContextMenuItem }) {
  const { cardId, player, first = [] } = item.counters!;
  const dispatch = useGameStore((s) => s.dispatch);
  const counters = useGameStore((s) => s.state?.cards[cardId]?.counters ?? NO_COUNTERS);
  const kinds = useGameStore((s) => matchCounterKinds(s.state, player));
  const [more, setMore] = useState(false);
  const offered = [...new Set([...first, ...kinds])];
  const rest = allCounterKinds().filter((name) => !offered.includes(name));
  const adjust = (counter: string, delta: number) => dispatch({ type: 'ADJUST_CARD_COUNTER', player, cardId, counter, delta });
  const has = Object.entries(counters).filter(([, n]) => n > 0);
  return (
    <div className="context-counters">
      <div className="context-counters-head">Counters</div>
      {has.map(([name, n]) => (
        <div key={name} className="context-counter-row">
          <span className="context-counter-name">{name}</span>
          <div className="context-token-stepper" role="group" aria-label={`${name} counters`}>
            <button type="button" onClick={() => adjust(name, -1)} aria-label={`Remove a ${name} counter`} title={`Remove a ${name} counter`}>
              −
            </button>
            <span aria-live="polite">{n}</span>
            <button type="button" onClick={() => adjust(name, 1)} aria-label={`Add a ${name} counter`} title={`Add a ${name} counter`}>
              +
            </button>
          </div>
        </div>
      ))}
      <div className="context-counter-chips">
        {offered
          .filter((name) => !counters[name])
          .map((name) => (
            <button key={name} type="button" className="context-counter-chip" onClick={() => adjust(name, 1)} title={`Add a ${name} counter`}>
              + {name}
            </button>
          ))}
        {more &&
          rest
            .filter((name) => !counters[name])
            .map((name) => (
              <button key={name} type="button" className="context-counter-chip context-counter-chip-more" onClick={() => adjust(name, 1)} title={`Add a ${name} counter`}>
                + {name}
              </button>
            ))}
        {!more && rest.length > 0 && (
          <button type="button" className="context-counter-chip context-counter-chip-custom" title="Every other counter in the game" onClick={() => setMore(true)}>
            More…
          </button>
        )}
        <button
          type="button"
          className="context-counter-chip context-counter-chip-custom"
          title="Add a counter by name"
          onClick={() => {
            const name = window.prompt('Counter name?', '')?.trim();
            if (name) adjust(name, 1);
          }}
        >
          Custom…
        </button>
      </div>
    </div>
  );
}

export function ContextMenu() {
  const contextMenu = useUIStore((s) => s.contextMenu);
  const closeContextMenu = useUIStore((s) => s.closeContextMenu);
  const ref = useRef<HTMLDivElement>(null);
  // Actual on-screen position, resolved from the real rendered menu size
  // (not a guessed item-count formula — this menu's height varies a lot
  // depending on which card it's for, e.g. the full per-card action list
  // vs. a short pile menu, and a wrong guess is exactly what let long
  // menus get cut off at the bottom of the viewport). `null` means "not
  // measured yet" — the menu renders invisibly at (0,0) for one frame so
  // it has real dimensions to measure, then snaps to its clamped position.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!contextMenu) {
      setPos(null);
      return;
    }
    setPos(null);
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const left = Math.min(contextMenu.x, window.innerWidth - rect.width - 8);
    const top = Math.min(contextMenu.y, window.innerHeight - rect.height - 8);
    setPos({ left: Math.max(4, left), top: Math.max(4, top) });
    // Re-run once the menu has actually rendered its real content (the
    // first layout pass after `contextMenu` changes still has last
    // render's items until this effect's own setState flushes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextMenu]);

  // The menu can grow while open (the Counters panel adds a row per new
  // counter, and More… opens up the rest): pull it back up so its bottom
  // stays on screen, never past where it opened.
  useEffect(() => {
    const el = ref.current;
    if (!contextMenu || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const h = el.getBoundingClientRect().height;
      setPos((p) => {
        if (!p) return p;
        const top = Math.max(4, Math.min(contextMenu.y, window.innerHeight - h - 8));
        return top === p.top ? p : { ...p, top };
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeContextMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeContextMenu();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu, closeContextMenu]);

  if (!contextMenu) return null;

  return (
    <div
      ref={ref}
      className="context-menu"
      // Invisible (but still laid out and measurable) until `pos` is
      // resolved, so the very first frame never flashes at the wrong,
      // unclamped spot before snapping into its real position.
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}
    >
      {contextMenu.items.map((item, i) => (
        <div key={`${i}:${item.label}`}>
          {item.separatorBefore && <div className="context-menu-separator" />}
          {item.counters ? (
            <CounterPanel item={item} />
          ) : item.token ? (
            <TokenRow item={item} onDone={closeContextMenu} />
          ) : (
          <button
            className={`context-menu-item${item.danger ? ' context-menu-item-danger' : ''}`}
            aria-disabled={!!item.why}
            onClick={() => {
              if (item.why) return;
              item.onClick?.();
              closeContextMenu();
            }}
          >
            {item.label}
            {item.why && <small>{item.why}</small>}
          </button>
          )}
        </div>
      ))}
    </div>
  );
}
