import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { affinityIconUrl, type Affinity } from '../data/affinities';
import type { CardInstance, GameState, PlayerId } from '../engine/types';
import { SFX, playSfx } from '../audio/sfx';
import { holdMusic } from '../audio/music';
import { ASCEND_COLORS, ascendKind } from './ascendPalette';

// The match's opening card: the two players and their Nexus Lords face off
// across a "VS" for a few seconds, then the screen drops away into the game
// and the Initiative roll starts (MatchFlow.tsx holds the roll until then).
// The viewer is always on the left.

/** How long the screen holds before dropping into the game. */
export const VS_HOLD_MS = 5000;
/** The drop into the game, after the hold. */
export const VS_EXIT_MS = 750;
/** The longest the match intro may hold the game music (the clip is ~8s). */
const INTRO_BACKSTOP_MS = 10000;

interface Props {
  players: GameState['players'];
  cards: GameState['cards'];
  viewer: PlayerId;
  goldfish: boolean;
  onDone: () => void;
}

const otherOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

function lordOf(cards: GameState['cards'], player: PlayerId): CardInstance | undefined {
  return Object.values(cards).find((c) => c.zone === 'nexusLord' && c.owner === player);
}

function Side({ name, lord, side, you }: { name: string; lord: CardInstance | undefined; side: 'left' | 'right'; you: boolean }) {
  const kind = ascendKind(lord?.affinity);
  return (
    <div className={`vs-side is-${side}${lord ? '' : ' is-empty'}`} style={{ '--vs-glow': glowOf(lord) } as CSSProperties}>
      <div className="vs-card">
        <div className="vs-card-glow" aria-hidden="true" />
        {lord?.imageUrl ? (
          <img src={lord.imageUrl} alt={lord.name} draggable={false} />
        ) : (
          <div className="vs-card-empty" aria-hidden="true">
            <span>?</span>
          </div>
        )}
      </div>
      <div className="vs-plate">
        {you && <span className="vs-you">You</span>}
        <span className="vs-name">{name}</span>
        <span className="vs-lord">
          {lord?.affinity && kind && (
            <img className="vs-affinity" src={affinityIconUrl(lord.affinity as Affinity)} alt="" draggable={false} />
          )}
          {lord ? lord.name : 'No one in this seat'}
        </span>
      </div>
    </div>
  );
}

export function VsScreen({ players, cards, viewer, goldfish, onDone }: Props) {
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  // Timers, not animation events: a hidden tab stops animations, and the
  // roll must still start when the screen is due to end.
  useEffect(() => {
    // The match's opening clash. In Goldfish this is the Start Game press
    // (its click sound is skipped for it); online, when the match opens.
    // The game's music waits for the intro to finish, which is after this
    // screen has gone. Not released on unmount for that reason; a backstop
    // releases it if the clip never plays to its end (blocked, cut off).
    const release = holdMusic();
    const [intro] = playSfx(SFX.matchIntro);
    intro.addEventListener('ended', release, { once: true });
    window.setTimeout(release, INTRO_BACKSTOP_MS);
    const out = window.setTimeout(() => setLeaving(true), VS_HOLD_MS);
    const done = window.setTimeout(() => doneRef.current(), VS_HOLD_MS + VS_EXIT_MS);
    return () => {
      window.clearTimeout(out);
      window.clearTimeout(done);
    };
  }, []);

  const opp = otherOf(viewer);
  return createPortal(
    <div className={`vs-layer${leaving ? ' is-leaving' : ''}`} role="dialog" aria-label={`${players[viewer].name} versus ${players[opp].name}`}>
      <div className="vs-backdrop" aria-hidden="true">
        <div className="vs-tint is-left" style={{ '--vs-glow': glowOf(lordOf(cards, viewer)) } as CSSProperties} />
        <div className="vs-tint is-right" style={{ '--vs-glow': glowOf(lordOf(cards, opp)) } as CSSProperties} />
        <svg className="vs-seam" viewBox="0 0 100 100" preserveAspectRatio="none">
          <line x1="56" y1="-2" x2="44" y2="102" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <div className="vs-stage">
        <Side name={players[viewer].name} lord={lordOf(cards, viewer)} side="left" you />
        <div className="vs-mark" aria-hidden="true">
          <span className="vs-mark-ring" />
          <span className="vs-mark-flash" />
          <span className="vs-mark-text">VS</span>
        </div>
        <Side name={players[opp].name} lord={lordOf(cards, opp)} side="right" you={false} />
      </div>
      <div className="vs-kicker">{goldfish ? 'Goldfish · Practice' : 'Game 1 · Best of Three'}</div>
    </div>,
    document.body,
  );
}

function glowOf(lord: CardInstance | undefined): string {
  const kind = ascendKind(lord?.affinity);
  return kind ? ASCEND_COLORS[kind].glow : '#9aa3b5';
}
