import { forwardRef, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { CardInstance } from '../engine/types';
import { AFFINITY_COLORS } from '../data/affinities';
import type { CardMark } from '../engine/uiStore';
import { LivingArt, livingArtFor } from './LivingArt';
import { LiveStats } from './LiveStats';

export type CardSize = 'sm' | 'md' | 'lg' | 'xl';

// Every size holds the true card ratio (63x88mm / 2.48x3.46in, h = w *
// 88/63) — the black border's real physical proportions, not the source
// art's crop ratio. Source art is stretched to fill via object-fit: fill
// (see .card-front-art img in index.css), so any mismatch between the two
// is absorbed there instead of distorting this layout box.
const SIZES: Record<CardSize, { w: number; h: number }> = {
  sm: { w: 76, h: 106 },
  md: { w: 115, h: 161 },
  lg: { w: 230, h: 321 }, // Nexus Lord card in the play area — legible without the hover preview
  xl: { w: 275, h: 384 }, // Hover preview — as wide as the chat/log window
};

// Exposed so anything that needs to size a wrapper AROUND a CardView (e.g.
// the deck builder's Nexus Lord flip-card container) can match its
// dimensions exactly without duplicating the SIZES table.
export function getCardDims(size: CardSize, scale = 1): { w: number; h: number } {
  const base = SIZES[size];
  return { w: base.w * scale, h: base.h * scale };
}

// +1/+1 and -1/-1 (and any other N/N stat counter) scale with the stack
// count instead of showing "how many of this counter" separately — three
// +1/+1 counters reads as "+3/+3", not "+1/+1 3". Anything that isn't a
// signed-N/signed-N pair (a plain named counter added via "Add counter…")
// falls back to the old "name value" display.
function formatCounter(key: string, value: number): string {
  // A named stat counter ("-1/-1 Mutate") scales the same, keeping its name.
  const match = key.match(/^([+-]\d+)\/([+-]\d+)( .+)?$/);
  if (!match) return `${key} ${value}`;
  const power = parseInt(match[1], 10) * value;
  const toughness = parseInt(match[2], 10) * value;
  const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
  return `${fmt(power)}/${fmt(toughness)}${match[3] ?? ''}`;
}

/** What it has only until end of turn, in short. */
function tempNotes(card: CardInstance): string[] {
  const temp = card.temp ?? [];
  const sum = (k: 'power' | 'toughness') => temp.reduce((n, t) => n + (t[k] ?? 0), 0);
  const signed = (n: number) => (n < 0 ? `${n}` : `+${n}`);
  const p = sum('power');
  const t = sum('toughness');
  return [
    ...new Set([
      ...(temp.some((x) => x.spawn) ? ['1/1 Spawn'] : []),
      ...(p || t ? [`${signed(p)}/${signed(t)} this turn`] : []),
      ...temp.flatMap((x) => [...(x.keyword ? [x.keyword] : []), ...(x.keywords ?? [])]),
      ...temp.flatMap((x) => x.note ?? []),
      ...(temp.some((x) => x.returnTo) ? ['Taken this turn'] : []),
    ]),
  ];
}

// The 5px/3px (top/bottom) black photo-border (sides 5px since Dec 2026,
// down from 6px), 5px corner radius, and 3px/
// 6px-radius Nexus Lord frame were all tuned by eye at specific reference
// sizes: regular cards at 'md' (115px, the size used almost everywhere in
// play — Hand/Field/Piles), Nexus Lords at 'lg' (230px, the play area's
// NexusLordPanel). Scaling every one of those ratios by the card's actual
// rendered width keeps the same proportions at every size (sm/xl included,
// plus any further `scale` multiplier) instead of the border/corners
// looking thin or square on a big card and chunky on a small one. At the
// reference size each formula reduces to exactly the original constant, so
// md/lg cards are pixel-identical to before this existed.
//
// The exceptions: the bottom border is a flat 1px hairline at every size,
// with a black fade over the card's credit strip (.card-front-art::after)
// carrying the dark into the card instead of a thick band — and the Nexus
// Lord's line is thinned to 2px at its 'lg' reference size.
function regularFaceStyle(w: number): CSSProperties {
  const top = Math.max(1, Math.round((w * 5) / 115));
  const bottom = 1;
  const radius = Math.max(1, Math.round((w * 5) / 115));
  return { borderTopWidth: top, borderRightWidth: top, borderLeftWidth: top, borderBottomWidth: bottom, borderRadius: radius };
}
function nexusLordFaceStyle(w: number): CSSProperties {
  // 2px at the 230px reference size: just enough to define the edge.
  const px = Math.max(1, Math.round((w * 2) / 230));
  const radius = Math.max(1, Math.round((w * 6) / 230));
  return { borderTopWidth: px, borderRightWidth: px, borderLeftWidth: px, borderBottomWidth: px, borderRadius: radius };
}

interface CardViewProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onClick' | 'onContextMenu'> {
  card: CardInstance;
  size?: CardSize;
  /** Multiplies the chosen size's width/height (and, since it derives from width, the border too). Default 1. */
  scale?: number;
  faceDown?: boolean;
  style?: CSSProperties;
  className?: string;
  onClick?: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  showCounters?: boolean;
  dimmed?: boolean;
  /** Baseline 180° orientation for cards in the opponent's zones (mockup: card art/text flips, but name/health/focus/lord/badges stay upright). */
  flipped180?: boolean;
  /** Ignores flipped180/exhausted rotation — used by the preview pane, which should always render upright. */
  forceUpright?: boolean;
  /** Shows the bottom-center targeting-arrow handle — omit for previews/overlays where dragging out an arrow doesn't make sense. */
  arrowButton?: boolean;
  onArrowPointerDown?: (e: React.PointerEvent) => void;
  /** Being chosen for an ability: how many times, or what it adds to the cost. */
  mark?: CardMark;
  /** Attacking or blocking (or being chosen to): tagged as such. */
  fight?: 'attack' | 'block';
}

// Placeholder "art": a colored panel keyed by affinity/type, standing in for
// real card images until the Phase 2 deck importer supplies artwork.
/** How long to wait before each retry of a card image that failed to load. */
const RETRY_DELAYS_MS = [600, 2000, 5000];

/**
 * A card image's src, retried when it fails to load. A dropped request
 * otherwise leaves the card showing a broken image until something happens
 * to redraw it (moving it to another zone) — which reads as art that
 * "sometimes doesn't load". Each retry adds a query string so the browser
 * really asks the server again instead of reusing the failure.
 */
function useRetryingSrc(url: string | undefined): { src: string | undefined; onError: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [forUrl, setForUrl] = useState(url);
  // A different image starts over.
  if (forUrl !== url) {
    setForUrl(url);
    setAttempt(0);
  }
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const src = url && attempt > 0 ? `${url}${url.includes('?') ? '&' : '?'}retry=${attempt}` : url;
  const onError = () => {
    // The art and its two overlays share one src — one retry for all three.
    if (attempt >= RETRY_DELAYS_MS.length || timer.current !== undefined) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setAttempt((a) => a + 1);
    }, RETRY_DELAYS_MS[attempt]);
  };
  return { src, onError };
}

/** Change the number with the picture: browsers keep the old one for a while otherwise (vercel.json). */
export const CARD_BACK = '/cards/card-back.webp?v=5';

export const CardView = forwardRef<HTMLDivElement, CardViewProps>(function CardView(
  { card, size = 'md', scale = 1, faceDown, style, className, onClick, onContextMenu, showCounters = true, dimmed, flipped180, forceUpright, arrowButton, onArrowPointerDown, mark, fight, ...rest },
  ref,
) {
  const base = SIZES[size];
  const w = base.w * scale;
  const h = base.h * scale;
  const isFaceDown = faceDown ?? card.faceDown;
  const palette = card.affinity ? AFFINITY_COLORS[card.affinity as keyof typeof AFFINITY_COLORS] : { bg: '#3a3a3a', border: '#888', fg: '#eee' };
  const isNexusLord = card.type === 'NexusLord';
  // Nexus Lords flip between two entirely different pieces of art (front =
  // un-ascended, back = ascended) rather than showing a generic face-down
  // back — swap the image source instead of routing through .card-back.
  const displayImageUrl = isNexusLord && card.isFlipped && card.backImageUrl ? card.backImageUrl : card.imageUrl;
  const art = useRetryingSrc(displayImageUrl);
  // An Ascended Lord's painting comes alive (LivingArt.tsx).
  const livingArt = isFaceDown ? null : livingArtFor(card);
  const back = useRetryingSrc(CARD_BACK);

  // Tap/untap plays a short lift-and-glow on the card face (see
  // .card-tap-anim in index.css) on top of the eased rotation itself — only
  // on an actual change, never on mount, so a board full of already-tapped
  // cards doesn't all flash when it first renders.
  const [tapAnim, setTapAnim] = useState<'tap' | 'untap' | null>(null);
  const prevExhausted = useRef(card.exhausted);
  useEffect(() => {
    if (prevExhausted.current === card.exhausted) return;
    prevExhausted.current = card.exhausted;
    if (forceUpright) return;
    setTapAnim(card.exhausted ? 'tap' : 'untap');
    const timer = setTimeout(() => setTapAnim(null), 900);
    return () => clearTimeout(timer);
  }, [card.exhausted, forceUpright]);

  const baseDeg = forceUpright ? 0 : (flipped180 ? 180 : 0) + (card.exhausted ? 90 : 0);
  const rotation = `rotate(${baseDeg}deg)`;
  const combinedTransform = style?.transform ? `${rotation} ${style.transform}` : rotation;

  return (
    <div
      ref={ref}
      // Hover tracking is done globally (see Board.tsx) via elementFromPoint
      // rather than onMouseEnter/onMouseLeave here — with cards overlapping
      // and rescaling in the hand fan, per-element enter/leave events can
      // fire out of order or get stuck; asking the browser "what's actually
      // painted at the cursor right now" on every move is unambiguous.
      data-card-id={card.id}
      className={`card-view${className ? ` ${className}` : ''}${dimmed ? ' card-dimmed' : ''}${tapAnim ? ` card-tap-anim card-tap-anim-${tapAnim}` : ''}`}
      style={{
        width: w,
        height: h,
        ...style,
        transform: combinedTransform,
      }}
      onClick={onClick}
      onContextMenu={onContextMenu}
      // No name tooltip on a Nexus Lord: hovering it pops it out (LordZoom.tsx).
      title={card.zone === 'nexusLord' ? undefined : card.name}
      {...rest}
    >
      {isFaceDown ? (
        <div className="card-face card-back" style={regularFaceStyle(w)}>
          <img src={back.src} alt="Card back" draggable={false} loading="lazy" onError={back.onError} />
        </div>
      ) : displayImageUrl ? (
        // Real card art already has name/cost/type/rules text baked in —
        // just render the picture, no placeholder text overlay. Nexus Lords
        // are borderless (the ornate frame is painted into the art itself)
        // and get a stepped shadow suggesting a thicker, more substantial card.
        <div
          className={`card-face card-front card-front-art${isNexusLord ? ' card-front-art-nexus-lord' : ''}`}
          style={isNexusLord ? nexusLordFaceStyle(w) : regularFaceStyle(w)}
        >
          <img src={art.src} alt={card.name} draggable={false} loading="lazy" onError={art.onError} />
          {/* The credit strip again, keyed down to its printed text and set
              symbol, drawn over the bottom fade (see .card-credit-overlay). */}
          {!isNexusLord && <img className="card-credit-overlay" src={art.src} alt="" aria-hidden="true" draggable={false} loading="lazy" onError={art.onError} />}
          {/* …and the set symbol on top of that, untouched. */}
          {!isNexusLord && <img className="card-symbol-overlay" src={art.src} alt="" aria-hidden="true" draggable={false} loading="lazy" onError={art.onError} />}
          {livingArt && <LivingArt spec={livingArt} src={art.src} />}
        </div>
      ) : (
        <div
          className="card-face card-front"
          style={{
            background: `linear-gradient(155deg, ${palette.bg} 0%, #00000055 100%)`,
            color: palette.fg,
            ...regularFaceStyle(w),
          }}
        >
          <div className="card-header">
            <span className="card-name">{card.name}</span>
            {card.cost !== undefined && <span className="card-cost">{card.cost}</span>}
          </div>
          <div className="card-type-line">{card.type}{card.affinity ? ` – ${card.affinity}` : ''}</div>
          <div className="card-art" style={{ borderColor: palette.border }} />
          {card.rulesText && <div className="card-rules">{card.rulesText}</div>}
          {(card.power !== undefined || card.toughness !== undefined) && (
            <div className="card-pt">{card.power ?? 0}/{card.toughness ?? 0}</div>
          )}
        </div>
      )}
      {card.zone === 'field' && !isFaceDown && <LiveStats card={card} width={w} turn={baseDeg} />}
      {/* Its combat glows (index.css), faded in and out by opacity. */}
      {card.zone === 'field' && <span className="card-combat-glow" aria-hidden="true" />}
      {fight && (
        <span className={`card-fight-tag is-${fight}`} style={{ transform: `translate(-50%, -50%) rotate(${-baseDeg}deg) translateY(${-w * 0.36}px)` }}>
          <svg viewBox="-8 -8 16 16" aria-hidden="true">
            <path d={fight === 'attack' ? 'M-6 -6 L5 5 M3 7 L7 3 M6 -6 L-5 5 M-3 7 L-7 3' : 'M0 -7 L6 -4.5 V0.5 C6 4 3 6.2 0 7.2 C-3 6.2 -6 4 -6 0.5 V-4.5 Z'} />
          </svg>
          {fight === 'attack' ? 'Attacking' : 'Blocking'}
        </span>
      )}
      {(mark?.n || mark?.note) && <span className="card-mark-note" style={{ transform: `translate(-50%, -50%) rotate(${-baseDeg}deg)` }}>{mark.n ?? mark.note}</span>}
      {showCounters && (Object.keys(card.counters).length > 0 || !!card.damage || !!card.temp?.length) && (
        <div className="card-counters">
          {!!card.damage && (
            <span className="card-counter-badge is-damage" title="Damage marked on it until end of turn">
              {card.damage} damage
            </span>
          )}
          {tempNotes(card).map((note) => (
            <span key={note} className="card-counter-badge is-temp" title="Until end of turn">
              {note}
            </span>
          ))}
          {Object.entries(card.counters).map(([k, v]) => (
            <span key={k} className="card-counter-badge">{formatCounter(k, v)}</span>
          ))}
        </div>
      )}
      {arrowButton && (
        // Grabbing this and dragging to another card/Nexus Lord draws a
        // targeting/blocking arrow between them (see ArrowLayer.tsx) —
        // stopPropagation keeps it from also being read as a normal card
        // drag (dnd-kit's listeners sit on this same element, one level up
        // in the DOM) or a plain card click (tap/untap, draw, etc.).
        <button
          type="button"
          className="card-arrow-btn"
          title="Drag to a card or Nexus Lord to point an arrow at it"
          onPointerDown={(e) => {
            e.stopPropagation();
            onArrowPointerDown?.(e);
          }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
        >
          <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3 v14 M12 17 l-5 -5 M12 17 l5 -5" />
          </svg>
        </button>
      )}
    </div>
  );
});
