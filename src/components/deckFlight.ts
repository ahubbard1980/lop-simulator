import { SFX, playSfx } from '../audio/sfx';
import { prefersReducedMotion } from './landFlight';
import { CARD_BACK } from './CardView';

// A card you've looked at (Learn, LearnChooser.tsx) going back to your deck.
// It lifts off and turns face down on its way to the pile, then either drops
// onto the top, or comes in beside the pile and slides underneath it.

const FLY_MS = 560;
const TUCK_MS = 400;

/**
 * Flies a copy of `from` (the card's picture where it's shown) to the deck
 * pile of `half`, and says how long that takes. The real card is in the pile
 * all along: only its place in the deck changes, which the pile doesn't show.
 */
export function flyToDeck(from: HTMLImageElement | HTMLElement, half: 'top' | 'bottom', place: 'top' | 'bottom'): number {
  const area = half === 'top' ? '.player-area-opponent' : '.player-area:not(.player-area-opponent)';
  const pile = document.querySelector<HTMLElement>(`${area} .pile-zone-deck .pile-stack > *`);
  if (!pile || prefersReducedMotion()) return 0;
  const a = from.getBoundingClientRect();
  const b = pile.getBoundingClientRect();
  if (!a.width || !b.width) return 0;

  // Outside, what moves (and is clipped as it goes under the pile); inside,
  // the card turning over.
  const ghost = document.createElement('div');
  ghost.className = 'deck-flight';
  Object.assign(ghost.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
  const card = document.createElement('div');
  card.className = 'deck-flight-card';
  const front = from.cloneNode(true) as HTMLElement;
  front.className = 'deck-flight-front';
  const back = document.createElement('img');
  back.className = 'deck-flight-back';
  back.src = CARD_BACK;
  back.alt = '';
  card.append(front, back);
  ghost.append(card);
  document.body.append(ghost);

  const at = (x: number, y: number, s: number) => `translate(${x}px, ${y}px) scale(${s})`;
  const x0 = a.left + a.width / 2 - (b.left + b.width / 2);
  const y0 = a.top + a.height / 2 - (b.top + b.height / 2);
  const s0 = a.width / b.width;
  // Beside the pile and a touch lower, where it can slide in under it.
  const beside = place === 'bottom' ? b.width : 0;
  const under = place === 'bottom' ? b.height * 0.035 : 0;
  const upside = half === 'top' ? 180 : 0;

  ghost.animate(
    [
      { transform: at(x0, y0, s0), easing: 'cubic-bezier(0.3, 0.5, 0.4, 1)' },
      { transform: at(beside + (x0 - beside) * 0.45, (under + y0) / 2 - b.height * 0.16, (1 + s0) / 2 + 0.06), offset: 0.45, easing: 'cubic-bezier(0.5, 0, 0.4, 1)' },
      { transform: at(beside, under, 1) },
    ],
    { duration: FLY_MS, fill: 'both' },
  );
  card.animate([{ transform: 'perspective(900px) rotateY(0deg) rotateZ(0deg)' }, { transform: `perspective(900px) rotateY(180deg) rotateZ(${upside}deg)` }], { duration: FLY_MS * 0.9, easing: 'ease-in-out', fill: 'both' });

  if (place === 'bottom') {
    // What has gone under the pile is cut away, so it never shows over it.
    const cut = (px: number) => `inset(-24px -24px -24px ${px}px)`;
    ghost.animate(
      [
        { transform: at(beside, under, 1), clipPath: cut(0) },
        { transform: at(0, under, 1), clipPath: cut(b.width) },
      ],
      { duration: TUCK_MS, delay: FLY_MS, easing: 'cubic-bezier(0.45, 0, 0.35, 1)', fill: 'forwards' },
    );
    window.setTimeout(() => playSfx(SFX.cardHover, pile), FLY_MS);
  } else {
    window.setTimeout(() => {
      playSfx(SFX.cardLand, pile);
      pile.animate([{ scale: '0.97' }, { scale: '1.012' }, { scale: '1' }], { duration: 300, easing: 'ease-out' });
    }, FLY_MS);
  }
  const total = FLY_MS + (place === 'bottom' ? TUCK_MS : 0);
  window.setTimeout(() => ghost.remove(), total);
  return total;
}
