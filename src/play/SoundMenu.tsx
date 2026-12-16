import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSoundSettings } from '../audio/settings';
import { SoundControls } from '../components/SoundControls';
import { Dialog } from './Dialog';
import { Icon } from './Symbols';

/**
 * The speaker in a screen's header: opens the sound menu under itself, with
 * the Master, Music and Sound Effects levels and Sound Off.
 */
export function SoundMenu({ className = '' }: { className?: string }) {
  const muted = useSoundSettings((s) => s.muted);
  const button = useRef<HTMLButtonElement>(null);
  /** Where the menu hangs from, while it's open. */
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const isOpen = at !== null;

  const open = () => {
    const r = button.current!.getBoundingClientRect();
    setAt({ top: r.bottom + 8, right: document.documentElement.clientWidth - r.right });
  };

  useEffect(() => {
    if (!isOpen) return;
    const close = () => setAt(null);
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [isOpen]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`pl-soundbtn${className ? ` ${className}` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={muted ? 'Sound menu (sound is off)' : 'Sound menu'}
        title="Sound"
        onClick={open}
      >
        <Icon name={muted ? 'sound-off' : 'sound-on'} />
        <Icon name="left" className="pl-ic pl-caret" />
      </button>
      {/* Beside the header, not in it, so the header's button styles don't reach the menu. */}
      {at &&
        createPortal(
          <Dialog className="pl-soundmenu" labelledBy="pl-soundName" style={at} onClose={() => setAt(null)}>
            <h2 id="pl-soundName">Sound</h2>
            <SoundControls />
          </Dialog>,
          button.current!.closest('.pl')!,
        )}
    </>
  );
}
