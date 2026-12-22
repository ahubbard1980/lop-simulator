import type { CSSProperties } from 'react';
import { useGameStore } from '../engine/store';
import { C } from './decks';

// Cards held up large while Curasais explains something printed small on
// them: a Nexus Lord's three numbers, and a card that reads one of them.

export type ShowcaseId = 'lord-stats' | 'leadership';

/** Part of a card's face, as fractions of its width and height. */
interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The medallions down the left of a Nexus Lord's card. */
const STATS = {
  intelligence: { x: 0.012, y: 0.736, w: 0.21, h: 0.08 },
  leadership: { x: 0.012, y: 0.82, w: 0.21, h: 0.08 },
  health: { x: 0.012, y: 0.904, w: 0.21, h: 0.08 },
} satisfies Record<string, Spot>;
const ALL_STATS: Spot = { x: 0.012, y: 0.736, w: 0.21, h: 0.248 };
/** "where X is your (crown)", on For Lumoria! */
const X_IS_CROWN: Spot = { x: 0.302, y: 0.664, w: 0.455, h: 0.044 };

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

function Face({ src, spot, onText }: { src?: string; spot: Spot; onText?: boolean }) {
  return (
    <div className="tut-show-card">
      <img src={src} alt="" draggable={false} />
      <i className={`tut-show-spot${onText ? ' is-on-text' : ''}`} style={{ left: pct(spot.x), top: pct(spot.y), width: pct(spot.w), height: pct(spot.h) }} />
    </div>
  );
}

/** That part of the card by itself, enlarged. */
function Crop({ src, spot }: { src?: string; spot: Spot }) {
  const style: CSSProperties = {
    backgroundImage: src ? `url("${src}")` : undefined,
    backgroundSize: `${pct(1 / spot.w)} ${pct(1 / spot.h)}`,
    backgroundPosition: `${pct(spot.x / (1 - spot.w))} ${pct(spot.y / (1 - spot.h))}`,
  };
  return <span className="tut-show-crop" style={style} />;
}

export function Showcase({ id }: { id: ShowcaseId }) {
  const lord = useGameStore((s) => s.state?.cards[C.lord]?.imageUrl);
  const chant = useGameStore((s) => s.state?.cards[C.forLumoria]?.imageUrl);
  return (
    <div className="tut-showcase" aria-hidden="true">
      {id === 'lord-stats' ? (
        <>
          <Face src={lord} spot={ALL_STATS} />
          <ul className="tut-show-legend">
            {(
              [
                ['intelligence', 'Intelligence', 'Makes some spells hit harder'],
                ['leadership', 'Leadership', 'Some cards call more creatures'],
                ['health', 'Health', 'The Life you start with'],
              ] as const
            ).map(([stat, name, what]) => (
              <li key={stat}>
                <Crop src={lord} spot={STATS[stat]} />
                <span>
                  <b>{name}</b>
                  {what}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <Face src={chant} spot={X_IS_CROWN} onText />
          <div className="tut-show-equals">
            <b>X</b>
            <span>=</span>
            <Crop src={lord} spot={STATS.leadership} />
          </div>
          <Face src={lord} spot={STATS.leadership} />
        </>
      )}
    </div>
  );
}
