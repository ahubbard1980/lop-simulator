import { useState, type ReactNode } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { UndoIcon, RedoIcon, RestartIcon, DiceIcon, SettingsIcon, LeaveIcon, ArrowClearIcon } from './icons';

interface ButtonBarProps {
  onLeave: () => void;
  /** Undo/redo/restart don't make sense against a shared authoritative log — hide them for networked matches. */
  netMode?: boolean;
}

type Role = 'gold' | 'green' | 'blue' | 'gray' | 'red';

/**
 * One tile: a dark metal button with its icon in the role's colour, lit in
 * that colour on hover. Its label shows in the bar's caption line while
 * hovered (there's no room for one under each of up to seven tiles).
 */
function Tile(props: {
  role: Role;
  label: string;
  onClick: () => void;
  onHover: (label: string | null) => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { role, label, onClick, onHover, disabled, className, children } = props;
  return (
    <button
      className={`bar-tile bar-tile-${role}${className ? ` ${className}` : ''}`}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      onPointerEnter={() => onHover(label)}
      onPointerLeave={() => onHover(null)}
      onFocus={() => onHover(label)}
      onBlur={() => onHover(null)}
    >
      {children}
    </button>
  );
}

export function ButtonBar({ onLeave, netMode }: ButtonBarProps) {
  const undo = useGameStore((s) => s.undo);
  const redo = useGameStore((s) => s.redo);
  const canUndo = useGameStore((s) => s.pointer > 0);
  const canRedo = useGameStore((s) => s.pointer < s.log.length);
  const restartSameDecks = useGameStore((s) => s.restartSameDecks);
  const dispatch = useGameStore((s) => s.dispatch);
  const arrowCount = useGameStore((s) => Object.keys(s.state?.arrows ?? {}).length);
  const activeViewer = useUIStore((s) => s.activeViewer);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const [caption, setCaption] = useState<string | null>(null);
  // Bumped on each roll so the die's tumble restarts even on quick re-rolls.
  const [rolls, setRolls] = useState(0);

  const handleLeave = () => {
    if (window.confirm('Leave and reset the game? This clears the current board.')) {
      onLeave();
    }
  };

  // Goes through the same dispatch() every other action uses, so it's
  // seeded/deterministic and relays over the network the same as a card
  // move — both players see the same roll in the shared log, no special
  // handling needed for online matches.
  const rollDice = () => {
    setRolls((n) => n + 1);
    dispatch({ type: 'ROLL_DICE', player: activeViewer, sides: 6 });
  };

  // A targeting/blocking arrow can end up with neither endpoint card
  // right-clickable (both moved into piles and buried under other cards),
  // which would otherwise leave it permanently stuck — this is the
  // guaranteed way out regardless of where its cards ended up. Only shown
  // once there's actually an arrow to clear.
  const clearArrows = () => {
    const arrows = useGameStore.getState().state?.arrows ?? {};
    Object.keys(arrows).forEach((arrowId) => dispatch({ type: 'REMOVE_ARROW', player: activeViewer, arrowId }));
  };

  return (
    <div className="button-bar-wrap">
      <div className={`button-bar-caption${caption ? ' is-shown' : ''}`} aria-hidden="true">
        {caption ?? ' '}
      </div>
      <div className="button-bar">
        {!netMode && (
          <div className="bar-group">
            <Tile role="gold" label="Undo" onClick={undo} onHover={setCaption} disabled={!canUndo}>
              <UndoIcon />
            </Tile>
            <Tile role="gold" label="Redo" onClick={redo} onHover={setCaption} disabled={!canRedo}>
              <RedoIcon />
            </Tile>
            <Tile role="green" label="Restart with same decks" onClick={restartSameDecks} onHover={setCaption}>
              <RestartIcon />
            </Tile>
          </div>
        )}
        <div className="bar-group">
          <Tile role="blue" label="Roll a d6" onClick={rollDice} onHover={setCaption}>
            <span key={rolls} className={rolls ? 'bar-dice-roll' : undefined}>
              <DiceIcon />
            </span>
          </Tile>
          {arrowCount > 0 && (
            <Tile role="gray" label={`Clear ${arrowCount === 1 ? 'the arrow' : `all ${arrowCount} arrows`}`} onClick={clearArrows} onHover={setCaption}>
              <ArrowClearIcon />
            </Tile>
          )}
        </div>
        <div className="bar-group">
          <Tile role="gray" label="Settings" onClick={() => setSettingsOpen(true)} onHover={setCaption}>
            <SettingsIcon />
          </Tile>
          <Tile role="red" label="Leave / reset game" onClick={handleLeave} onHover={setCaption}>
            <LeaveIcon />
          </Tile>
        </div>
      </div>
    </div>
  );
}
