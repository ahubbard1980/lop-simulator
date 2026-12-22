import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { canConcentrate } from '../engine/concentrate';
import { hasLeylineInHand, lateLeyline } from '../engine/leylineStep';
import { useUIStore } from '../engine/uiStore';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { SFX, hoverSoundFor, playSfx, preloadSfx } from '../audio/sfx';
import { ConcentrateSigil } from './ConcentrateFx';
import { prefersReducedMotion, useAfterFx } from './landFlight';

// The Concentrate phase's signage, on the board's center divider (see
// engine/concentrate.ts).
//
// The rune in the plaque's medallion is the whole opening (~2.6s). With a
// burst of magical energy it blooms huge at the middle of the divider (full
// size ~0.6s, on the sound's peak) while the word CONCENTRATE draws itself
// together over it and a line fades up beneath. Then, as the title
// dissolves, the rune shrinks and slides to its place at the plaque's left
// end — and the plaque builds out of it as it goes, revealed from the
// middle outward with its left edge riding the rune, so the rune arrives
// with the finished bar behind it: the name, what to do, and Back Up. It
// lands with a flash; its glow, orbiting sparks and ripple come up.
//
// Back Up is for when the last pass was a mistake. Either player can press
// it; it readies the Leylines Concentrated with, takes back their Focus,
// and gives the player who passed last the Action again. New Turn ends the
// phase once both players have pressed it.

const TITLE = 'Concentrate';
/** The rune reaches its place in the plaque (the 92% keyframes of INTRO_MS). */
const ARRIVE_MS = 2390;
const INTRO_MS = 2600;
/** How much bigger the rune blooms than it rests: 440px across against the medallion's rune (84% of 68px). */
const BLOOM_SCALE = 440 / (0.84 * 68);

export function ConcentrateBanner() {
  const concentrating = useAfterFx(useGameStore((s) => !!s.state?.concentrate));
  // Back Up is aimed at this phase, so a late press can't back out of a later one.
  const phase = useGameStore((s) => s.state?.concentrate?.id);
  const dispatch = useGameStore((s) => s.dispatch);
  const viewer = useUIStore((s) => s.activeViewer);
  // You can still play this turn's Leyline (and have one to play).
  const canPlayLate = useGameStore((s) => !!s.state && lateLeyline(s.state, viewer) && hasLeylineInHand(s.state, viewer));
  // What this player can do here: only a ready Leyline that prints Concentrate, and not after an Edict or Ultimate.
  const acted = useGameStore((s) => !!s.state?.turnUse?.[viewer]?.lordActed);
  const canUse = useGameStore((s) => {
    const { state } = s;
    return !!state && Object.values(state.cards).some((c) => c.owner === viewer && !c.exhausted && canConcentrate(state, c));
  });
  useEffect(() => preloadSfx(SFX.concentrateBurst), []);

  // The opening plays only when the phase begins while you watch — not on
  // a reload into it, nor while an online game is still catching up.
  const [intro, setIntro] = useState(0);
  const [arrived, setArrived] = useState(false);
  const was = useRef<boolean | null>(null);
  // Before paint, so the plaque never shows for a frame ahead of the opening.
  useLayoutEffect(() => {
    const before = was.current;
    was.current = concentrating;
    if (!concentrating) {
      setIntro(0);
      return;
    }
    if (before !== false) return;
    const net = useMultiplayerStore.getState();
    if (net.mySeat !== null && !net.synced) return;
    playSfx(SFX.concentrateBurst);
    if (prefersReducedMotion()) return;
    setArrived(false);
    setIntro((n) => n + 1);
  }, [concentrating]);
  useEffect(() => {
    if (!intro) return;
    const land = window.setTimeout(() => setArrived(true), ARRIVE_MS);
    const end = window.setTimeout(() => setIntro(0), INTRO_MS);
    return () => {
      window.clearTimeout(land);
      window.clearTimeout(end);
    };
  }, [intro]);

  // Where the rune blooms: the middle of the plaque (which sits centered on
  // the divider), measured from where the medallion rests — from layout
  // offsets, which the running animation doesn't move.
  const bannerRef = useRef<HTMLDivElement>(null);
  const medallionRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const banner = bannerRef.current;
    const med = medallionRef.current;
    if (!intro || !banner || !med) return;
    const restX = med.offsetLeft + med.offsetWidth / 2;
    const restY = med.offsetTop; // top: 50% with translateY(-50%)
    banner.style.setProperty('--fx', `${banner.offsetWidth / 2 - restX}px`);
    banner.style.setProperty('--fy', `${banner.offsetHeight / 2 - restY}px`);
    banner.style.setProperty('--fs', `${BLOOM_SCALE}`);
  }, [intro]);

  if (!concentrating) return null;

  const opening = intro > 0;
  return (
    <>
      {opening && (
        <>
          {/* Under the plaque: the dimming and the light behind the rune. */}
          <div key={`b${intro}`} className="conc-intro-back" aria-hidden="true">
            <div className="conc-intro-glow" />
          </div>
          {/* Over it: the streak, the title and the line beneath. */}
          <div key={`f${intro}`} className="conc-intro" aria-hidden="true">
            <div className="conc-intro-streak" />
            <div className="conc-intro-title">
              {TITLE.split('').map((ch, i) => (
                <span key={i} style={{ animationDelay: `${0.18 + Math.abs(i - (TITLE.length - 1) / 2) * 0.05}s` }}>
                  {ch}
                </span>
              ))}
            </div>
            <div className="conc-intro-sub">The Lords draw deep upon their Leylines</div>
          </div>
        </>
      )}
      <div
        ref={bannerRef}
        className={`concentrate-banner${opening ? ' is-opening' : ''}${opening && !arrived ? ' is-blooming' : ''}`}
        role="status"
      >
        <div className="concentrate-plaque">
          <div className="concentrate-banner-text">
            <span className="concentrate-banner-title">Concentrate</span>
            <span className="concentrate-banner-hint">
              {canPlayLate && 'Play a Leyline from your hand · '}
              {acted
                ? 'You used an Edict or Ultimate, so you can’t Concentrate this turn'
                : canUse
                  ? 'Exhaust a glowing Leyline for 1 Focus (only Leylines with Concentrate on them)'
                  : 'You have no ready Leyline with Concentrate on it'}
              {' · both press New Turn to end'}
            </span>
          </div>
          <button
            type="button"
            className="concentrate-back-btn"
            title="Back to the Action Phase: ready these Leylines, return their Focus, and give the last player to pass the Action again"
            onPointerOver={hoverSoundFor}
            onClick={() => {
              playSfx(SFX.passAction);
              dispatch({ type: 'CONCENTRATE_BACK', player: viewer, phase });
            }}
          >
            <svg className="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 14 4 9l5-5" />
              <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
            </svg>
            <span>Back Up</span>
          </button>
        </div>
        {/* The medallion: its disc, the rune with a soft glow behind it, a
            bright core, sparks in orbit, a pulse rippling out — and, as the
            opening's rune lands, a flash. */}
        <div ref={medallionRef} className="concentrate-medallion">
          <span className="conc-medallion-disc" />
          <span className="conc-medallion-ripple conc-medallion-extra" />
          <ConcentrateSigil className="conc-sigil-glow" />
          <ConcentrateSigil className="conc-sigil-main" />
          <span className="conc-medallion-core conc-medallion-extra" />
          {[0, 1, 2].map((i) => (
            <span key={i} className={`conc-orbit conc-orbit-${i} conc-medallion-extra`}>
              <span className="conc-spark" />
            </span>
          ))}
          {opening && arrived && <span className="conc-medallion-flash" />}
        </div>
      </div>
    </>
  );
}
