import { useEffect, useRef, useState } from 'react';
import { hoverSoundFor } from '../audio/sfx';
import { usePlayStore, type DeckSource, type PlayMode } from './playStore';
import { Icon } from './Symbols';
import type { OnlineRoom, RoomAction } from './useOnlineRoom';

interface MatchSetupProps {
  room: OnlineRoom;
  /** The main button: what it says, whether it can be pressed, and what it does. */
  go: { label: string; disabled: boolean; run: () => void };
  /** The player's name if they leave the box empty. */
  defaultName: string;
  customName: string | null;
  /** Why the chosen deck can't be played, if it can't. */
  deckProblem: string | null;
  onPickDeck: () => void;
  /** Offered to someone who hasn't finished the tutorial. */
  onTutorial: (() => void) | null;
  /** On a phone the panel is a sheet, with a close button. */
  onClose?: () => void;
}

const MODES: Choice<PlayMode>[] = [
  { id: 'practice', label: 'Practice', icon: 'solo' },
  { id: 'online', label: 'Online', icon: 'duo' },
];
const SOURCES: Choice<DeckSource>[] = [
  { id: 'starter', label: 'Starter' },
  { id: 'random', label: 'Random' },
  { id: 'mine', label: 'My Decks' },
];
const ROOMS: Choice<RoomAction>[] = [
  { id: 'create', label: 'Create' },
  { id: 'join', label: 'Join' },
];

/** The Match Setup panel: how to play, with which deck, as whom. */
export function MatchSetup({ room, go, defaultName, customName, deckProblem, onPickDeck, onTutorial, onClose }: MatchSetupProps) {
  const { mode, source, playerName, setMode, setSource, setPlayerName } = usePlayStore();
  const online = mode === 'online' && room.signedIn;
  const joining = online && room.action === 'join';

  const hint =
    mode === 'online'
      ? `Play a friend with a room code.${online ? '' : ' Sign in to connect.'}`
      : source === 'random'
        ? 'Draw a new deck from your Lord’s affinity.'
        : 'Practice solo on an empty board (Goldfish).';

  return (
    <form
      id="pl-setup"
      className="pl-setup"
      aria-labelledby="pl-formtitle"
      onSubmit={(e) => {
        e.preventDefault();
        if (!go.disabled) go.run();
      }}
    >
      <div className="pl-inlay">
        <Icon name="corner" className="pl-corner" />
        <Icon name="corner" className="pl-corner" />
        <Icon name="corner" className="pl-corner" />
        <Icon name="corner" className="pl-corner" />
        <i />
      </div>
      {onClose && (
        <button type="button" className="pl-closeSheet pl-x" aria-label="Close match setup" onClick={onClose}>
          <Icon name="close" />
        </button>
      )}
      <h2 id="pl-formtitle">Match Setup</h2>

      {room.waiting ? (
        <Waiting room={room} />
      ) : (
        <>
          <div className="pl-setting">
            <Segments label="Game Mode" choices={MODES} value={mode} onChange={setMode} />
            <p className="pl-hint">{hint}</p>
          </div>

          {online && (
            <div className="pl-setting">
              <Segments label="Room" choices={ROOMS} value={room.action} onChange={room.setAction} />
            </div>
          )}

          <div className="pl-setting">
            <Segments
              label="Deck Type"
              choices={mode === 'online' ? SOURCES.filter((s) => s.id !== 'random') : SOURCES}
              value={source}
              onChange={(s) => {
                setSource(s);
                if (s === 'mine') onPickDeck();
              }}
            />
            {source === 'mine' && (
              <button type="button" id="pl-customTitle" onClick={onPickDeck}>
                <span>{customName ?? 'Choose a saved deck'}</span>
                <Icon name="left" />
              </button>
            )}
            {deckProblem && <p className="pl-hint pl-problem">{deckProblem}</p>}
          </div>

          {(mode === 'practice' || online) && (
            <div className={`pl-setting${joining ? ' pl-pair' : ''}`}>
              {joining && (
                <div>
                  <label className="pl-label" htmlFor="pl-code">
                    Room Code
                  </label>
                  <div className="pl-input pl-code">
                    <input
                      id="pl-code"
                      value={room.joinCode}
                      onChange={(e) => room.setJoinCode(e.target.value)}
                      placeholder="ABC123"
                      maxLength={6}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="pl-label" htmlFor="pl-player">
                  Player Name
                </label>
                <div className="pl-input">
                  <Icon name="person" />
                  <input
                    id="pl-player"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder={defaultName}
                    maxLength={24}
                    autoComplete="off"
                  />
                </div>
              </div>
            </div>
          )}

          {room.error && mode === 'online' && (
            <p className="pl-hint pl-problem" role="alert">
              {room.error}
            </p>
          )}

          <button id="pl-start" className="pl-primary" type="submit" data-sfx="none" onPointerOver={hoverSoundFor} disabled={go.disabled}>
            <Icon name="blade" />
            <span>{go.label}</span>
          </button>
          {onTutorial && mode === 'practice' && source !== 'mine' && (
            <button type="button" className="pl-plain pl-tutorial" onPointerOver={hoverSoundFor} onClick={onTutorial}>
              New here? Play the tutorial
            </button>
          )}
        </>
      )}
    </form>
  );
}

interface Choice<T extends string> {
  id: T;
  label: string;
  icon?: 'solo' | 'duo';
}

/** A labelled row of choices, one of them picked. */
function Segments<T extends string>({ label, choices, value, onChange }: { label: string; choices: Choice<T>[]; value: T; onChange: (value: T) => void }) {
  return (
    <>
      <span className="pl-label" aria-hidden="true">
        {label}
      </span>
      <div className="pl-segments" role="group" aria-label={label} onPointerOver={hoverSoundFor}>
        {choices.map((c) => (
          <button key={c.id} type="button" aria-pressed={c.id === value} onClick={() => onChange(c.id)}>
            {c.icon && <Icon name={c.icon} />}
            {c.label}
          </button>
        ))}
      </div>
    </>
  );
}

/** In a room, until the other player arrives (the match then takes over the screen). */
function Waiting({ room }: { room: OnlineRoom }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const { roomCode } = room;

  const copy = (code: string) => {
    void navigator.clipboard.writeText(code);
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="pl-waiting">
      <p role="status">
        <span className="pl-spinner" aria-hidden="true" />
        Waiting for the other player…
      </p>
      {roomCode && (
        <>
          <span className="pl-label">Room Code</span>
          <div className="pl-roomcode">
            <output>{roomCode}</output>
            <button type="button" className="pl-outline" onClick={() => copy(roomCode)}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="pl-hint">Send this code to your friend. The match starts when they join.</p>
        </>
      )}
      <button type="button" className="pl-plain" onClick={room.cancel}>
        Cancel
      </button>
    </div>
  );
}
