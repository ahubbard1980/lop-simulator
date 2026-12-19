import { useGameStore } from '../engine/store';
import type { CardInstance } from '../engine/types';
import { statLine, statTones, useShownLine } from './shown';

// A creature's attack and defense as they stand, over the two printed in its
// bottom corners: gold as printed, green when raised, red when lowered.
// Defense, on a shield, is what's left of it after damage. Both stay upright
// whichever way the card is turned.

export function LiveStats({ card, width, turn }: { card: CardInstance; width: number; turn: number }) {
  const now = useShownLine(card.id, useGameStore((s) => statLine(s.state, card.id)));
  if (!now) return null;
  const { attack: a, defense: d } = statTones(card, now);
  const { n: attack } = a;
  const { n: left, full: defense, damage } = d;
  const was = (n: number | undefined) => (n === undefined ? '' : ` (printed ${n})`);
  // Bigger for its card on the board, where the printed ones are too small to read.
  const large = width > 200;
  const style = { fontSize: width * (large ? 0.078 : 0.135), transform: `rotate(${-turn}deg)` };
  return (
    <>
      <span className={`live-stat${large ? ' is-large' : ''} is-attack ${a.tone}`} style={style} title={`Attack ${attack}${was(card.power)}`}>
        <b>{attack}</b>
      </span>
      <span className={`live-stat${large ? ' is-large' : ''} is-defense ${d.tone}`} style={style} title={damage ? `Defense ${defense}, ${damage} damage: ${left} left` : `Defense ${defense}${was(card.toughness)}`}>
        <b>{left}</b>
      </span>
    </>
  );
}
