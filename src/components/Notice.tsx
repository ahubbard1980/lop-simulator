import { useEffect } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { hoverSoundFor, playSfx, SFX } from '../audio/sfx';

// A line over the hand for a moment: why a card couldn't be played, with a
// button to do it by hand when that's still possible.

const STAYS_MS = 5000;
const STAYS_WITH_ACTION_MS = 9000;

export function Notice() {
  const notice = useUIStore((s) => s.notice);
  const clear = useUIStore((s) => s.clearNotice);
  // Once anything happens, it's about a moment that has passed.
  useEffect(() => useGameStore.subscribe((s, prev) => s.state !== prev.state && useUIStore.getState().notice && clear()), [clear]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(clear, notice.action ? STAYS_WITH_ACTION_MS : STAYS_MS);
    return () => window.clearTimeout(t);
  }, [notice, clear]);
  if (!notice) return null;
  return (
    <div key={notice.id} className="board-notice" role="status">
      <span>{notice.text}</span>
      {notice.action && (
        <button
          type="button"
          className="ability-btn"
          onPointerOver={hoverSoundFor}
          onClick={() => {
            playSfx(SFX.click);
            clear();
            notice.action!.run();
          }}
        >
          {notice.action.label}
        </button>
      )}
      <button type="button" className="board-notice-x" aria-label="Dismiss" onClick={clear}>
        ×
      </button>
    </div>
  );
}
