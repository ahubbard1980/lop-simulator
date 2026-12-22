import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useUIStore } from '../engine/uiStore';

/**
 * Buttons that move combat along, in the one place such buttons live: beside
 * your Nexus Lord, in place of Attack and Pass (NexusLordPanel.tsx). `more`,
 * a second row, takes New Turn's place while it's there.
 */
export function ActionSlot({ children, more }: { children: ReactNode; more?: ReactNode }) {
  const slot = useUIStore((s) => s.actionSlot);
  if (!slot) return null;
  return createPortal(
    <>
      <div className="action-row">{children}</div>
      {more && <div className="action-row is-second">{more}</div>}
    </>,
    slot,
  );
}
