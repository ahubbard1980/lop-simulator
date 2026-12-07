import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';

// Sits on the board's center divider so who has Initiative reads at a
// glance without hunting through either sidebar — separate from (and
// visually distinct in color from) the gold "has the Action" glow on
// .player-area, since those two were getting confused for each other.
// Purely informational: Initiative always alternates automatically on New
// Turn (see reducer.ts), there's nothing here to click.
//
// An icy medallion: a faceted spearhead pointing at the holder's half,
// chevrons streaming into it, a beam of light thrown toward that half, and
// a notched ring turning slowly round it. Everything is drawn pointing up
// and the whole badge turns 180° to point down, so the flip animates as
// one piece; a flash ring marks each change of hands.
export function InitiativeIndicator() {
  const initiative = useGameStore((s) => s.state?.initiative);
  const activeViewer = useUIStore((s) => s.activeViewer);
  if (!initiative) return null;

  // The board always renders the viewer's own side at the bottom (see
  // Board.tsx's bottomPlayer/topPlayer) — pointing down means "toward my
  // side," up means "toward the opponent's," regardless of p1/p2 seating.
  const pointsDown = initiative === activeViewer;
  const holderLabel = pointsDown ? 'You' : 'Opponent';

  return (
    <div
      className={`initiative-indicator${pointsDown ? ' initiative-indicator-down' : ''}`}
      title={`Initiative: ${holderLabel}`}
      role="img"
      aria-label={`Initiative: ${holderLabel}`}
    >
      <span className="initiative-beam" />
      {/* Re-keyed on every change of hands, so the flash replays. */}
      <span key={initiative} className="initiative-flash" />
      <svg className="initiative-badge" viewBox="-20 -20 40 40" aria-hidden="true">
        <defs>
          <radialGradient id="ini-core" cx="0" cy="-4" r="20" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#24496a" />
            <stop offset="1" stopColor="#0a1621" />
          </radialGradient>
          <linearGradient id="ini-head-l" x1="0" y1="-12" x2="0" y2="6" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="0.5" stopColor="#bfe6ff" />
            <stop offset="1" stopColor="#5aa9e0" />
          </linearGradient>
          <linearGradient id="ini-head-r" x1="0" y1="-12" x2="0" y2="6" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#d9f0ff" />
            <stop offset="0.55" stopColor="#7fc4ee" />
            <stop offset="1" stopColor="#2f6f9e" />
          </linearGradient>
          <clipPath id="ini-clip">
            <circle r="13" />
          </clipPath>
        </defs>
        <circle className="ini-base" r="17.2" fill="url(#ini-core)" />
        <circle className="ini-rim" r="17.2" />
        <circle className="ini-ticks" r="14.6" />
        <g clipPath="url(#ini-clip)">
          {[0, 1, 2].map((i) => (
            <path key={i} className="ini-chevron" d="M -5 4 L 0 -1 L 5 4" style={{ animationDelay: `${-i * 0.8}s` }} />
          ))}
        </g>
        {/* The spearhead: two facets, lit side and shaded side. */}
        <path d="M 0 -12 L 0 3 L -7.5 -1.5 Z" fill="url(#ini-head-l)" />
        <path d="M 0 -12 L 7.5 -1.5 L 0 3 Z" fill="url(#ini-head-r)" />
        <path className="ini-head-edge" d="M 0 -12 L 7.5 -1.5 L 0 3 L -7.5 -1.5 Z" />
        <path className="ini-glint" d="M 0 -12 L 0 3" />
      </svg>
    </div>
  );
}
