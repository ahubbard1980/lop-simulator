import { useGameStore } from '../engine/store';
import { statsOf } from '../engine/stats';
import { isCreature } from '../engine/creatureTypes';
import type { CardInstance } from '../engine/types';

// A creature's attack and defense as they stand, over the two printed in its
// bottom corners: gold as printed, green when raised, red when lowered.
// Defense, on a shield, is what's left of it after damage. Both stay upright
// whichever way the card is turned.

export function LiveStats({ card, width, turn }: { card: CardInstance; width: number; turn: number }) {
  const now = useGameStore((s) => {
    const live = s.state?.cards[card.id];
    const stats = live && isCreature(live) ? statsOf(s.state!, live) : null;
    return stats ? `${stats.attack}/${stats.defense}/${live!.damage ?? 0}` : null;
  });
  if (!now) return null;
  const [attack, defense, damage] = now.split('/').map(Number);
  const tone = (n: number, printed: number | undefined) => (printed === undefined || n === printed ? '' : n > printed ? ' is-up' : ' is-down');
  const left = defense - damage;
  const was = (n: number | undefined) => (n === undefined ? '' : ` (printed ${n})`);
  // Bigger for its card on the board, where the printed ones are too small to read.
  const large = width > 200;
  const style = { fontSize: width * (large ? 0.078 : 0.135), transform: `rotate(${-turn}deg)` };
  return (
    <>
      <span className={`live-stat${large ? ' is-large' : ''} is-attack${tone(attack, card.power)}`} style={style} title={`Attack ${attack}${was(card.power)}`}>
        <b>{attack}</b>
      </span>
      <span className={`live-stat${large ? ' is-large' : ''} is-defense${damage ? ' is-down' : tone(defense, card.toughness)}`} style={style} title={damage ? `Defense ${defense}, ${damage} damage: ${left} left` : `Defense ${defense}${was(card.toughness)}`}>
        <b>{left}</b>
      </span>
    </>
  );
}
