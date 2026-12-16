import type { ReactNode } from 'react';
import { Dialog } from '../play/Dialog';
import { Icon } from '../play/Symbols';

/** A window over the Deck Builder: a title, a close button and its contents. */
export function DeckLayer({ kind, title, onClose, children }: { kind: string; title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog className={`ed-layer ed-${kind}`} labelledBy="ed-layer-title" onClose={onClose} closeButton={false}>
      <div className="ed-lhead">
        <h3 id="ed-layer-title">{title}</h3>
        <button type="button" className="ed-exit" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </Dialog>
  );
}
