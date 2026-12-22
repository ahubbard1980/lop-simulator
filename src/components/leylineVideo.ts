import { useEffects } from '../effects';
import { prefersReducedMotion } from './landFlight';

// The end-of-match backdrop's files (LeylineBackdrop.tsx), and fetching them ahead of time.

/** Bump when the videos are re-rendered, so cached copies are replaced. */
const VERSION = 2;
export const INTRO = `/outro/leylines-intro.mp4?v=${VERSION}`;
export const LOOP = `/outro/leylines-loop.mp4?v=${VERSION}`;
export const POSTER = `/outro/leylines-poster.jpg?v=${VERSION}`;

/** A still instead: for players who don't want movement, or whose computer or connection is better off without 20 MB of it. */
export const showStill = () =>
  prefersReducedMotion() ||
  useEffects.getState().level === 'low' ||
  !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

/** Each video, downloaded whole (so it plays without stalling) — or, if that fails, its URL to stream. */
const fetched = new Map<string, Promise<string>>();
export function fetchVideo(url: string): Promise<string> {
  let p = fetched.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => {
        // A missing file can come back as the app's HTML page — only a video will do.
        if (!r.ok || !r.headers.get('content-type')?.startsWith('video/')) throw new Error(String(r.status));
        return r.blob();
      })
      .then((b) => URL.createObjectURL(b))
      .catch(() => {
        fetched.delete(url);
        return url;
      });
    fetched.set(url, p);
  }
  return p;
}

/** Starts downloading the backdrop — at match point, so it's there when the match ends. */
export function preloadLeylineBackdrop() {
  if (showStill()) {
    new Image().src = POSTER;
    return;
  }
  void fetchVideo(INTRO).then(() => fetchVideo(LOOP));
}
