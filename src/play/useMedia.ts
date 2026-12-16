import { useCallback, useSyncExternalStore } from 'react';
import { usePlayStore } from './playStore';

/** Whether a CSS media query matches, kept up to date. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', changed);
      return () => m.removeEventListener('change', changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

/** The phone layout: setup moves into a sheet, behind the bar at the bottom. */
export const PHONE = '(max-width: 740px)';

/** Whether these screens may move: the Motion setting, and the device's own reduced-motion one. */
export function useMotion(): boolean {
  const on = usePlayStore((s) => s.motion);
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  return on && !reduced;
}
