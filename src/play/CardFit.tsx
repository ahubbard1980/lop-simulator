import { useLayoutEffect, useRef, useState } from 'react';
import { CardView, getCardDims } from '../components/CardView';
import type { CardTemplate } from '../data/placeholderCards';
import { cardKey } from '../deck/cardPool';
import { templateToPreviewCard } from '../deck/preview';

/** An element's width, kept up to date. 0 until it has been measured. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

/** A game card (CardView) as wide as the box it's in. */
export function CardFit({ tmpl, className }: { tmpl: CardTemplate; className?: string }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  return (
    <div ref={ref} className={`pl-cardfit${className ? ` ${className}` : ''}`}>
      {width > 0 && (
        <CardView card={templateToPreviewCard(tmpl, cardKey(tmpl))} size="lg" scale={width / getCardDims('lg').w} showCounters={false} forceUpright />
      )}
    </div>
  );
}
