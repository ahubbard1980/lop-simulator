import { useEffect, useRef, useState } from 'react';
import type { CardInstance } from '../engine/types';
import { hoverSoundFor, playSfx, SFX } from '../audio/sfx';
import { flyToDeck } from './deckFlight';

// Learn: the top cards of your deck, each with its two places to go — Top or
// Bottom. Pressing one sends the card there (deckFlight.ts); with the last
// one placed, Learn is done.

type Place = 'top' | 'bottom';

export function LearnChooser({ title, cards, half, onDone }: { title: string; cards: CardInstance[]; half: Place; /** Both in the order they were put there: each goes over, or under, the ones before it. */ onDone: (bottom: string[], top: string[]) => void }) {
  const [placed, setPlaced] = useState<{ id: string; place: Place }[]>([]);
  const pictures = useRef(new Map<string, HTMLElement>());
  const timer = useRef<number | undefined>(undefined);
  const finish = useRef(onDone);
  useEffect(() => {
    finish.current = onDone;
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const left = cards.filter((c) => !placed.some((p) => p.id === c.id));
  const put = (card: CardInstance, place: Place) => {
    if (!left.includes(card)) return;
    playSfx(SFX.click);
    const picture = pictures.current.get(card.id);
    const ms = picture ? flyToDeck(picture, half, place) : 0;
    const all = [...placed, { id: card.id, place }];
    setPlaced(all);
    const goingTo = (where: Place) => all.filter((p) => p.place === where).map((p) => p.id);
    // Once the last card is home: whatever comes next (a draw, say) starts from there.
    if (left.length === 1) timer.current = window.setTimeout(() => finish.current(goingTo('bottom'), goingTo('top')), ms);
  };

  if (!left.length) return null;
  const one = cards.length === 1;
  return (
    <div className="ability-prompt learn-prompt" role="region" aria-label={title}>
      <div className="ability-words">
        <span className="ability-title">{title}</span>
        <span className="ability-text">{one ? 'This is the top card of your deck. Where should it go?' : `These are the top ${cards.length} cards of your deck, in order. Each one you put on top goes over the last.`}</span>
      </div>
      <div className="learn-cards">
        {cards.map((card) => (
          <div key={card.id} className={`learn-card${left.includes(card) ? '' : ' is-gone'}`}>
            <div
              className="learn-picture"
              ref={(el) => {
                if (el) pictures.current.set(card.id, el);
                else pictures.current.delete(card.id);
              }}
            >
              {card.imageUrl ? <img src={card.imageUrl} alt={card.name} draggable={false} /> : <span className="ability-card-name">{card.name}</span>}
            </div>
            <div className="learn-buttons">
              <button type="button" className="ability-btn is-main" aria-label={`${card.name}: top of your deck`} onPointerOver={hoverSoundFor} onClick={() => put(card, 'top')}>
                <Arrow /> Top
              </button>
              <button type="button" className="ability-btn is-main" aria-label={`${card.name}: bottom of your deck`} onPointerOver={hoverSoundFor} onClick={() => put(card, 'bottom')}>
                <Arrow down /> Bottom
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Arrow({ down }: { down?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={down ? 'M12 4v16M5 13l7 7 7-7' : 'M12 20V4M5 11l7-7 7 7'} />
    </svg>
  );
}
