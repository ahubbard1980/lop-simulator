import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import { CATEGORY_LABELS, DECK_SECTIONS, categoryOf, getUniversalCardIndex, printedKey, type DeckBuilderCategory } from '../deck/cardPool';
import { templateToPreviewCard } from '../deck/preview';
import { sideboardOf, type Deck, type DeckEntry, type DeckPart } from '../deck/types';
import { SIDEBOARD_MAX } from '../deck/validate';
import { CardView, getCardDims } from './CardView';
import { ZoneCorners } from './ZoneCorners';
import { prefersReducedMotion } from './landFlight';
import { hoverSoundFor } from '../audio/sfx';

// Between games of a match (MatchFlow.tsx): your deck's cards as pictures,
// the main deck in the bottom two thirds grouped by type and then cost, the
// sideboard in the top third. Clicking a card moves one copy across; copies
// of a card sit in one stack (fanned like Leylines on the field, up to
// three deep, with a count past that). Submit Deck sends the deck for the
// next game.

const STACK_SHOWN = 3;
/** Card size, as a multiple of the small card size (76px wide). */
const FIT_MAX = 2;
const FIT_MIN = 0.5;
const FLY_MS = 420;
const SLIDE_MS = 360;
const EASE = 'cubic-bezier(0.2, 0.8, 0.3, 1)';

interface Stack {
  /** printedKey — every art of one card shares a stack. */
  id: string;
  tmpl: CardTemplate;
  /** One entry key per copy, in order; the last is the one on top. */
  copies: string[];
}

function bump(list: DeckEntry[], key: string, delta: number): DeckEntry[] {
  if (delta > 0) {
    return list.some((e) => e.key === key) ? list.map((e) => (e.key === key ? { ...e, count: e.count + 1 } : e)) : [...list, { key, count: 1 }];
  }
  return list.flatMap((e) => (e.key === key ? (e.count > 1 ? [{ ...e, count: e.count - 1 }] : []) : [e]));
}

const countOf = (list: DeckEntry[]) => list.reduce((n, e) => n + e.count, 0);

const sectionOf = (tmpl: CardTemplate): DeckBuilderCategory => categoryOf(tmpl.type) ?? 'creatures';
const byCostThenName = (a: Stack, b: Stack) => (a.tmpl.cost ?? 99) - (b.tmpl.cost ?? 99) || a.tmpl.name.localeCompare(b.tmpl.name);

function stacksOf(list: DeckEntry[], index: Map<string, CardTemplate>): Stack[] {
  const byId = new Map<string, Stack>();
  for (const entry of list) {
    const tmpl = index.get(entry.key);
    if (!tmpl) continue;
    const id = printedKey(tmpl);
    const stack = byId.get(id) ?? { id, tmpl, copies: [] };
    for (let i = 0; i < entry.count; i++) stack.copies.push(entry.key);
    byId.set(id, stack);
  }
  return [...byId.values()];
}

export function SideboardWindow(props: {
  deck: Deck;
  /** The game this deck is for. */
  nextGame: number;
  /** "You 1 – 0 Opponent" */
  score: string;
  closing: boolean;
  onSubmit: (deck: Deck) => void;
}) {
  const { deck, nextGame, score, closing, onSubmit } = props;
  const index = useMemo(() => getUniversalCardIndex(), []);
  const [main, setMain] = useState<DeckEntry[]>(deck.entries);
  const [side, setSide] = useState<DeckEntry[]>(sideboardOf(deck));
  const startMain = useMemo(() => countOf(deck.entries), [deck]);
  const rootRef = useRef<HTMLDivElement>(null);

  // Cards as large as the window allows: the largest size at which neither
  // zone needs to scroll, found by halving the range between a size that fits
  // and one that doesn't — all before anything paints. A resize starts over.
  const [fit, setFit] = useState(FIT_MAX);
  const range = useRef({ lo: FIT_MIN, hi: FIT_MAX });
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const over = [...root.querySelectorAll<HTMLElement>('.sb-zone-body')].some((el) => el.scrollHeight > el.clientHeight + 1);
    const r = range.current;
    if (over) {
      r.hi = fit;
      // What fitted before doesn't any more (a card moved): look lower.
      if (r.lo >= fit) r.lo = FIT_MIN;
    } else {
      r.lo = fit;
    }
    if (r.hi - r.lo > 0.03) setFit((r.lo + r.hi) / 2);
    else if (over && fit > FIT_MIN) setFit(r.lo);
  }, [fit, main, side]);
  useEffect(() => {
    const win = rootRef.current?.querySelector('.sb-window');
    if (!win) return;
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) {
        first = false;
        return;
      }
      range.current = { lo: FIT_MIN, hi: FIT_MAX };
      setFit(FIT_MAX);
    });
    ro.observe(win);
    return () => ro.disconnect();
  }, []);
  const scale = fit;
  const { w: cardW, h: cardH } = getCardDims('sm', scale);
  const dx = cardW * 0.3;
  const dy = cardW * 0.13;

  const mainStacks = useMemo(() => stacksOf(main, index), [main, index]);
  const sideStacks = useMemo(
    () =>
      stacksOf(side, index).sort(
        (a, b) => DECK_SECTIONS.indexOf(sectionOf(a.tmpl)) - DECK_SECTIONS.indexOf(sectionOf(b.tmpl)) || byCostThenName(a, b),
      ),
    [side, index],
  );
  // Main deck: one block per card type, and within it one column group per cost.
  const sections = useMemo(
    () =>
      DECK_SECTIONS.filter((cat) => cat !== 'nexusLords')
        .map((cat) => {
          const stacks = mainStacks.filter((st) => sectionOf(st.tmpl) === cat).sort(byCostThenName);
          const costs: { cost: number | null; stacks: Stack[] }[] = [];
          for (const st of stacks) {
            const cost = st.tmpl.cost ?? null;
            const last = costs[costs.length - 1];
            if (last && last.cost === cost) last.stacks.push(st);
            else costs.push({ cost, stacks: [st] });
          }
          return { cat, count: stacks.reduce((n, st) => n + st.copies.length, 0), costs };
        })
        .filter((sec) => sec.count > 0),
    [mainStacks],
  );

  const mainCount = countOf(main);
  const sideCount = countOf(side);
  const sideFull = sideCount >= SIDEBOARD_MAX;

  // --- Moving a card: it flies to its new stack while the rest slide over. ---
  const flight = useRef<{ to: string; clone: HTMLElement; from: DOMRect } | null>(null);
  const before = useRef<Map<string, DOMRect>>(new Map());
  const [flash, setFlash] = useState<string | null>(null);

  const move = (stack: Stack, from: DeckPart) => {
    if (closing) return;
    if (from === 'main' && sideFull) {
      setFlash(`The sideboard holds ${SIDEBOARD_MAX} cards — move one back first.`);
      return;
    }
    const key = stack.copies[stack.copies.length - 1];
    const root = rootRef.current;
    if (root && !prefersReducedMotion()) {
      before.current = new Map(
        [...root.querySelectorAll<HTMLElement>('[data-sb-stack]')].map((el) => [el.dataset.sbStack!, el.getBoundingClientRect()]),
      );
      const top = root.querySelector<HTMLElement>(`[data-sb-stack="${from}:${CSS.escape(stack.id)}"] .sb-card:last-of-type`);
      if (top) {
        const rect = top.getBoundingClientRect();
        const clone = top.cloneNode(true) as HTMLElement;
        clone.classList.add('sb-flying');
        Object.assign(clone.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
        flight.current = { to: `${from === 'main' ? 'side' : 'main'}:${stack.id}`, clone, from: rect };
      }
    }
    if (from === 'main') {
      setMain((l) => bump(l, key, -1));
      setSide((l) => bump(l, key, 1));
    } else {
      setSide((l) => bump(l, key, -1));
      setMain((l) => bump(l, key, 1));
    }
    setFlash(null);
  };

  useLayoutEffect(() => {
    const root = rootRef.current;
    const f = flight.current;
    flight.current = null;
    if (!root || !f) return;
    // Everything that moved slides from where it was.
    for (const el of root.querySelectorAll<HTMLElement>('[data-sb-stack]')) {
      const was = before.current.get(el.dataset.sbStack!);
      if (!was) continue;
      const now = el.getBoundingClientRect();
      const ox = was.left - now.left;
      const oy = was.top - now.top;
      if (Math.abs(ox) < 1 && Math.abs(oy) < 1) continue;
      el.animate([{ transform: `translate(${ox}px, ${oy}px)` }, { transform: 'none' }], { duration: SLIDE_MS, easing: EASE });
    }
    // The moved card flies onto the top of its new stack.
    const dest = root.querySelector<HTMLElement>(`[data-sb-stack="${CSS.escape(f.to)}"] .sb-card:last-of-type`);
    if (!dest) return;
    const to = dest.getBoundingClientRect();
    document.body.appendChild(f.clone);
    dest.style.visibility = 'hidden';
    const land = () => {
      dest.style.visibility = '';
      f.clone.remove();
    };
    const anim = f.clone.animate(
      [
        { transform: 'translate(0, 0) scale(1)', offset: 0 },
        {
          transform: `translate(${(to.left - f.from.left) * 0.5}px, ${(to.top - f.from.top) * 0.5 - 40}px) scale(1.12)`,
          offset: 0.45,
        },
        { transform: `translate(${to.left - f.from.left}px, ${to.top - f.from.top}px) scale(${to.width / f.from.width})`, offset: 1 },
      ],
      { duration: FLY_MS, easing: EASE, fill: 'forwards' },
    );
    anim.onfinish = land;
    // A hidden tab can hold animations back; never leave the card invisible.
    const t = window.setTimeout(land, FLY_MS + 400);
    return () => window.clearTimeout(t);
  }, [main, side]);

  useEffect(() => () => document.querySelectorAll('.sb-flying').forEach((el) => el.remove()), []);

  // --- Reading a card: a large copy follows the cursor, like the board's preview. ---
  const [hover, setHover] = useState<{ tmpl: CardTemplate; key: string; x: number; y: number } | null>(null);
  const onHover = (tmpl: CardTemplate, key: string) => (e: React.PointerEvent) => setHover({ tmpl, key, x: e.clientX, y: e.clientY });

  const renderStack = (stack: Stack, part: DeckPart) => {
    const shown = stack.copies.slice(-STACK_SHOWN);
    const blocked = part === 'main' && sideFull;
    return (
      <button
        key={stack.id}
        type="button"
        className={`sb-stack${blocked ? ' is-blocked' : ''}`}
        data-sb-stack={`${part}:${stack.id}`}
        style={{ width: cardW + (shown.length - 1) * dx, height: cardH + (shown.length - 1) * dy }}
        onClick={() => move(stack, part)}
        onPointerMove={onHover(stack.tmpl, stack.copies[stack.copies.length - 1])}
        onPointerLeave={() => setHover(null)}
        aria-label={`${stack.tmpl.name}, ${stack.copies.length} ${stack.copies.length === 1 ? 'copy' : 'copies'} — move one to the ${part === 'main' ? 'sideboard' : 'main deck'}`}
        title={part === 'main' ? 'Move one to the sideboard' : 'Move one to the main deck'}
      >
        {shown.map((key, i) => (
          <div key={i} className="sb-card" style={{ left: i * dx, top: i * dy, zIndex: i }}>
            <CardView card={templateToPreviewCard(index.get(key) ?? stack.tmpl, key)} size="sm" scale={scale} showCounters={false} forceUpright />
          </div>
        ))}
        {stack.copies.length > 1 && <span className="sb-stack-count">×{stack.copies.length}</span>}
      </button>
    );
  };

  const submit = () => onSubmit({ ...deck, entries: main, sideboard: side });

  const previewDims = getCardDims('xl', 1.1);
  let pvLeft = 0;
  let pvTop = 0;
  if (hover) {
    pvLeft = hover.x + 22;
    pvTop = hover.y - previewDims.h / 2;
    if (pvLeft + previewDims.w > window.innerWidth) pvLeft = hover.x - 22 - previewDims.w;
    pvTop = Math.max(6, Math.min(window.innerHeight - previewDims.h - 6, pvTop));
  }

  return (
    <div ref={rootRef} className={`sb-layer${closing ? ' is-closing' : ''}`}>
      <div className="sb-backdrop" />
      <div className="sb-window" role="dialog" aria-modal="true" aria-label={`Sideboarding for game ${nextGame}`}>
        <ZoneCorners className="zone-corners-flush" />
        <header className="sb-head">
          <div className="sb-title">
            <span className="sb-kicker">
              Game {nextGame - 1} complete · {score}
            </span>
            <h2>Sideboarding</h2>
          </div>
          <div className="sb-counts">
            <span className={mainCount === startMain ? '' : 'is-off'}>
              Main Deck <b>{mainCount}</b>
            </span>
            <span className={sideCount > SIDEBOARD_MAX ? 'is-off' : ''}>
              Sideboard <b>{sideCount}</b>/{SIDEBOARD_MAX}
            </span>
          </div>
          <button type="button" className="btn-gold btn-ornate sb-submit" onClick={submit} onPointerOver={hoverSoundFor} disabled={closing}>
            Submit Deck
          </button>
        </header>
        <div className={`sb-flash${flash ? ' is-shown' : ''}`} role="status">
          {flash ??
            (mainCount !== startMain
              ? `Your main deck has ${mainCount} cards — it started this match with ${startMain}.`
              : `Click a card to move it between your deck and sideboard, then submit your deck for game ${nextGame}.`)}
        </div>

        <section className="sb-zone sb-zone-side" aria-label="Sideboard">
          <div className="sb-zone-label">Sideboard</div>
          <div className="sb-zone-body">
            {sideStacks.length === 0 ? (
              <p className="sb-empty">Click cards in your main deck to move them here.</p>
            ) : (
              <div className="sb-stacks">{sideStacks.map((st) => renderStack(st, 'side'))}</div>
            )}
          </div>
        </section>

        <section className="sb-zone sb-zone-main" aria-label="Main deck">
          <div className="sb-zone-label">Main Deck</div>
          <div className="sb-zone-body sb-sections">
            {sections.map((sec, i) => (
              <div key={sec.cat} className="sb-section" style={{ animationDelay: `${0.18 + i * 0.07}s` }}>
                <div className="sb-section-head">
                  {CATEGORY_LABELS[sec.cat]} <span>{sec.count}</span>
                </div>
                <div className="sb-costs">
                  {sec.costs.map((group) => (
                    <div key={group.cost ?? 'none'} className="sb-cost-group">
                      {group.cost !== null && <span className="sb-cost">{group.cost}</span>}
                      <div className="sb-stacks">{group.stacks.map((st) => renderStack(st, 'main'))}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      {hover && (
        <div className="hover-preview sb-preview" style={{ left: pvLeft, top: pvTop }}>
          <CardView card={templateToPreviewCard(index.get(hover.key) ?? hover.tmpl, hover.key)} size="xl" scale={1.1} showCounters={false} forceUpright />
        </div>
      )}
    </div>
  );
}
