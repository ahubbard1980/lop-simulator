import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Icon } from './Symbols';

interface DialogProps {
  /** The panel's look: 'pl-cardview', 'pl-deckview'… (or `ed-layer ed-…` in the Deck Builder). */
  className?: string;
  /** Names the window for screen readers: the id of its heading. */
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  /** Off for a window that draws its own header with a close button. */
  closeButton?: boolean;
  id?: string;
  style?: CSSProperties;
}

/**
 * A window over the setup screen or the Deck Builder, on the browser's own
 * <dialog>: it keeps the keyboard inside, closes on Escape or a click outside,
 * and hands focus back to whatever opened it. Mounted means open.
 */
export function Dialog({ className, labelledBy, onClose, children, closeButton = true, id, style }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    el.scrollTop = 0;
    return () => el.close();
  }, []);

  return (
    <dialog
      ref={ref}
      id={id}
      className={className}
      style={style}
      aria-labelledby={labelledBy}
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
      onPointerDown={(e) => {
        // Only a press that starts on the backdrop itself closes it — not a
        // text selection dragged out of a field.
        if (e.target !== ref.current) return;
        const r = ref.current.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close.current();
      }}
    >
      {closeButton && (
        <button type="button" className="pl-x" title="Close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      )}
      {children}
    </dialog>
  );
}
