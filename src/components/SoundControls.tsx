import { useEffect, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useSoundSettings } from '../audio/settings';

// The sound settings: Master, Music and Sound Effects levels plus Sound Off.
// One panel, used in the in-game Settings window (SettingsModal.tsx) and
// behind the speaker button in the setup screen's header (SoundMenuButton).

type Level = 'master' | 'music' | 'sfx';

const LEVELS: { key: Level; label: string; hint: string }[] = [
  { key: 'master', label: 'Master Volume', hint: 'Everything' },
  { key: 'music', label: 'Music', hint: 'Menu and game themes' },
  { key: 'sfx', label: 'Sound Effects', hint: 'Clicks, cards, dice and the rest' },
];

export function SoundControls() {
  const settings = useSoundSettings();
  const { muted, setLevel, setMuted } = settings;
  return (
    <div className={`sound-controls${muted ? ' is-muted' : ''}`}>
      {LEVELS.map(({ key, label, hint }) => {
        const pct = Math.round(settings[key] * 100);
        return (
          <label key={key} className="sound-row">
            <span className="sound-row-head">
              <span className="sound-row-label">
                {label}
                <small>{hint}</small>
              </span>
              <span className="sound-row-value">{pct}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={pct}
              disabled={muted}
              style={{ '--fill': `${pct}%` } as CSSProperties}
              onChange={(e) => setLevel(key, Number(e.target.value) / 100)}
            />
          </label>
        );
      })}
      <button type="button" className={`sound-off${muted ? ' is-on' : ''}`} aria-pressed={muted} onClick={() => setMuted(!muted)}>
        <SpeakerIcon muted={!muted} />
        {muted ? 'Turn Sound On' : 'Turn Sound Off'}
      </button>
    </div>
  );
}

/** A speaker, with waves, or crossed out when `muted`. */
export function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5L6 9H3v6h3l5 4z" fill="currentColor" stroke="none" />
      {muted ? (
        <path d="M16 9l5 6M21 9l-5 6" />
      ) : (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </>
      )}
    </svg>
  );
}

/**
 * The setup screen's way in: a speaker button for the site header that
 * opens the sound settings in a small window.
 */
export function SoundMenuButton() {
  const muted = useSoundSettings((s) => s.muted);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button type="button" className="nav-link sound-link" aria-label="Sound settings" title="Sound" onClick={() => setOpen(true)}>
        <SpeakerIcon muted={muted} />
        Sound
      </button>
      {open &&
        createPortal(
          <div className="zone-overlay-backdrop" onClick={() => setOpen(false)}>
            <div className="zone-overlay settings-modal" role="dialog" aria-label="Sound" onClick={(e) => e.stopPropagation()}>
              <div className="zone-overlay-header">
                <span>Sound</span>
                <button onClick={() => setOpen(false)}>Close</button>
              </div>
              <div className="settings-section">
                <SoundControls />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
