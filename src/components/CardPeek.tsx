import { useCallback, useEffect, useRef, useState } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import { cardKey } from '../deck/cardPool';
import { templateToPreviewCard } from '../deck/preview';
import { CardView, getCardDims } from './CardView';

/** The mouse rests on a card this long before it blows up, so sweeping across the grid doesn't flash. */
const PEEK_DELAY_MS = 220;
/** Space between the blown-up card and the tile, and the window's edges. */
const GAP = 16;
/** The blown-up card's height: more for a tall tile (a Nexus Lord's), less in a short window. */
const PEEK_HEIGHT = 500;

interface Peek {
  tmpl: CardTemplate;
  /** Showing a Nexus Lord's Ascended side. */
  back: boolean;
  /** The tile it came from, as it was on screen. */
  tile: DOMRect;
}

/**
 * The large card shown beside a tile of the Deck Builder's grid while the
 * mouse is on it. `enter` and `leave` go on the tile; `hide` puts it away at
 * once (the grid scrolled, a window opened over it…).
 */
export function useCardPeek() {
  const [peek, setPeek] = useState<Peek | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setPeek(null);
  }, []);
  const enter = useCallback(
    (tmpl: CardTemplate, el: HTMLElement, back = false) => {
      hide();
      timer.current = window.setTimeout(() => setPeek({ tmpl, back, tile: el.getBoundingClientRect() }), PEEK_DELAY_MS);
    },
    [hide],
  );
  /** The Lord under the mouse was turned over. */
  const turn = useCallback((back: boolean) => setPeek((p) => p && { ...p, back }), []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { peek, enter, hide, turn };
}

/** The blown-up card itself: on whichever side of its tile has more room. */
export function CardPeek({ peek: { tmpl, back, tile } }: { peek: Peek }) {
  const base = getCardDims('xl');
  const scale = Math.min(Math.max(PEEK_HEIGHT, tile.height * 1.3), window.innerHeight - GAP * 2) / base.h;
  const { w, h } = getCardDims('xl', scale);
  const onRight = tile.left + tile.width / 2 < window.innerWidth / 2;
  const left = onRight ? Math.min(tile.right + GAP, window.innerWidth - w - GAP) : Math.max(tile.left - GAP - w, GAP);
  const top = Math.max(GAP, Math.min(tile.top + tile.height / 2 - h / 2, window.innerHeight - h - GAP));
  return (
    <div className="ed-peek" style={{ left, top }} aria-hidden="true">
      <CardView
        card={{ ...templateToPreviewCard(tmpl, `${cardKey(tmpl)}-peek`), isFlipped: back }}
        size="xl"
        scale={scale}
        showCounters={false}
        forceUpright
      />
    </div>
  );
}
