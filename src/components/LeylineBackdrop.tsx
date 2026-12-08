import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './landFlight';
import { fetchVideo, INTRO, LOOP, POSTER } from './leylineVideo';

// The end-of-match backdrop: the five Leylines as wide bands of magic weaving
// over and under each other. Pre-rendered (src/dev/leylineBands.ts, via
// outro-render.html) rather than drawn live — two videos: the bands sweeping
// in, then a 30-second loop that picks up on the intro's last frame and
// repeats seamlessly. With reduced motion, a still.

export function LeylineBackdrop() {
  const [reduced] = useState(prefersReducedMotion);
  const [intro, setIntro] = useState<string | null>(null);
  const [loop, setLoop] = useState<string | null>(null);
  const [introDone, setIntroDone] = useState(false);
  const [phase, setPhase] = useState<'wait' | 'intro' | 'loop'>('wait');
  const introRef = useRef<HTMLVideoElement>(null);
  const loopRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (reduced) return;
    let live = true;
    void fetchVideo(INTRO)
      .then((u) => {
        if (live) setIntro(u);
        return fetchVideo(LOOP);
      })
      .then((u) => {
        if (live) setLoop(u);
      });
    return () => {
      live = false;
    };
  }, [reduced]);

  // `muted` set as a property before play() — the attribute alone isn't reliable for autoplay.
  useEffect(() => {
    const v = introRef.current;
    if (!v || !intro) return;
    v.muted = true;
    v.play().catch(() => setIntroDone(true));
  }, [intro]);

  // The loop takes over on the intro's last frame (or straight away, if the intro can't play).
  useEffect(() => {
    const v = loopRef.current;
    if (!v || !loop || !introDone) return;
    v.muted = true;
    v.play().catch(() => {});
  }, [loop, introDone]);

  if (reduced) {
    return (
      <div className="leyline-backdrop is-loop" aria-hidden="true">
        <img className="is-on" src={POSTER} alt="" />
      </div>
    );
  }
  return (
    <div className={`leyline-backdrop is-${phase}`} aria-hidden="true">
      {intro && (
        <video
          ref={introRef}
          src={intro}
          muted
          playsInline
          preload="auto"
          onPlaying={() => setPhase((p) => (p === 'wait' ? 'intro' : p))}
          onEnded={() => setIntroDone(true)}
          onError={() => setIntroDone(true)}
        />
      )}
      {loop && (
        <video
          ref={loopRef}
          className={phase === 'loop' ? 'is-on' : undefined}
          src={loop}
          muted
          loop
          playsInline
          preload="auto"
          onPlaying={() => setPhase('loop')}
        />
      )}
    </div>
  );
}
