import { useEffect, useState } from 'react';
import { matchWinner } from '../engine/match';
import { useGameStore } from '../engine/store';
import { useAuthStore } from '../net/authStore';
import { REJOIN_KEY, useMultiplayerStore } from '../net/multiplayerStore';
import { AccountDialog } from '../play/AccountDialog';
import { Symbols } from '../play/Symbols';

// How an online match's connection is doing, in two places:
//  - NetStatusRows: a line in the sidebar's match info, always there online
//    ("Live", "Reconnecting…", "Sending 2 moves…") with the opponent's state;
//  - NetBanner: a pill at the top of the board, only for things that need
//    the player's attention (offline, opponent gone, versions differ, boards
//    disagree, a refused move, signed out). With the opponent gone a few
//    minutes, it's also where their match can be claimed.

type Tone = 'ok' | 'wait' | 'warn' | 'bad';

function useHealth(): { tone: Tone; label: string; detail: string } {
  const s = useMultiplayerStore();
  const queued = s.outbox.queued;
  const moves = `${queued} move${queued === 1 ? '' : 's'}`;
  if (!s.online)
    return { tone: 'bad', label: 'Offline', detail: queued ? `${moves} will send when you reconnect` : 'Moves will send when you reconnect' };
  if (s.updating) return { tone: 'warn', label: 'Updating…', detail: 'The game was updated: bringing your match along' };
  if (s.versionMismatch) return { tone: 'bad', label: 'Version mismatch', detail: 'The game was updated: your opponent needs to refresh' };
  if (s.desync === 'persistent') return { tone: 'bad', label: 'Out of sync', detail: "Boards still don't match — both players should refresh" };
  if (s.desync === 'repairing') return { tone: 'warn', label: 'Resyncing…', detail: 'Rebuilding the board from the server' };
  if (s.link === 'down') return { tone: 'warn', label: 'Reconnecting…', detail: queued ? `${moves} queued` : 'Catching up as soon as the link is back' };
  if (s.outbox.failing) return { tone: 'warn', label: `Sending ${moves}…`, detail: s.outbox.lastError ?? 'Retrying' };
  if (!s.synced || s.link === 'connecting') return { tone: 'wait', label: 'Syncing…', detail: 'Catching up with the match' };
  return { tone: 'ok', label: 'Live', detail: queued ? `${moves} sending` : 'Connected — every move confirmed' };
}

export function NetStatusRows() {
  const mySeat = useMultiplayerStore((s) => s.mySeat);
  const opponentOnline = useMultiplayerStore((s) => s.opponentOnline);
  const opponentName = useMultiplayerStore((s) => s.opponentName);
  const health = useHealth();
  if (!mySeat) return null;
  return (
    <div className="match-info-row net-status-row">
      <span className={`net-status net-tone-${health.tone}`} title={health.detail}>
        <i className="net-dot" aria-hidden="true" />
        {health.label}
      </span>
      {opponentOnline !== null && (
        <span className={`net-status net-opp ${opponentOnline ? 'net-tone-ok' : 'net-tone-bad'}`} title={opponentOnline ? 'Connected' : 'Not connected'}>
          <i className="net-dot" aria-hidden="true" />
          {opponentName ?? 'Opponent'} {opponentOnline ? 'online' : 'away'}
        </span>
      )}
    </div>
  );
}

/** True once `on` has held for `ms` — so a blip doesn't flash a banner. */
function useSustained(on: boolean, ms: number): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!on) {
      setHeld(false);
      return;
    }
    const t = window.setTimeout(() => setHeld(true), ms);
    return () => window.clearTimeout(t);
  }, [on, ms]);
  return on && held;
}

/** How long an opponent can be gone before the match can be claimed. */
const CLAIM_AFTER_MS = 3 * 60_000;

/** Seconds left until the match can be claimed from an opponent who's gone; null while they're here, or there's nothing to claim. */
function useClaim(away: boolean): number | null {
  const open = useGameStore((s) => !!s.state?.match && !matchWinner(s.state.match));
  const [left, setLeft] = useState<number | null>(null);
  const counting = away && open;
  useEffect(() => {
    if (!counting) return;
    const at = performance.now() + CLAIM_AFTER_MS;
    const tick = () => setLeft(Math.max(0, Math.ceil((at - performance.now()) / 1000)));
    tick();
    const t = window.setInterval(tick, 500);
    return () => {
      window.clearInterval(t);
      setLeft(null);
    };
  }, [counting]);
  return counting ? left : null;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function NetBanner() {
  const mySeat = useMultiplayerStore((s) => s.mySeat);
  const online = useMultiplayerStore((s) => s.online);
  const link = useMultiplayerStore((s) => s.link);
  const opponentOnline = useMultiplayerStore((s) => s.opponentOnline);
  const opponentName = useMultiplayerStore((s) => s.opponentName);
  const versionMismatch = useMultiplayerStore((s) => s.versionMismatch);
  const updating = useMultiplayerStore((s) => s.updating);
  const code = useMultiplayerStore((s) => s.code);
  const signedOut = useSustained(useAuthStore((s) => s.initialized && !s.user), 1500);
  const [signingIn, setSigningIn] = useState(false);
  const claim = useClaim(opponentOnline === false && online && link !== 'down');
  const desync = useMultiplayerStore((s) => s.desync);
  const rejectedMove = useMultiplayerStore((s) => s.rejectedMove);
  const failing = useMultiplayerStore((s) => s.outbox.failing);
  const queued = useMultiplayerStore((s) => s.outbox.queued);
  const linkDown = useSustained(link === 'down', 4000);
  const sendStuck = useSustained(failing, 4000);
  const opponentAway = useSustained(opponentOnline === false, 4000);
  const [rejectShown, setRejectShown] = useState<string | null>(null);

  useEffect(() => {
    if (!rejectedMove) return;
    setRejectShown(rejectedMove);
    const t = window.setTimeout(() => setRejectShown(null), 7000);
    return () => window.clearTimeout(t);
  }, [rejectedMove]);

  if (!mySeat) return null;
  const moves = `${queued} move${queued === 1 ? '' : 's'}`;
  let banner: { tone: Tone; text: string; button?: { label: string; press: () => void } } | null = null;
  if (!online) banner = { tone: 'bad', text: queued ? `You're offline — ${moves} will send when you reconnect` : "You're offline — reconnecting when the network is back" };
  else if (signedOut)
    banner = {
      tone: 'bad',
      text: 'You’ve been signed out. Your match is saved: sign in to carry on.',
      button: {
        label: 'Sign In',
        press: () => {
          // Some ways of signing in leave the page: then it comes back here.
          if (code) sessionStorage.setItem(REJOIN_KEY, code);
          setSigningIn(true);
        },
      },
    };
  else if (updating === 'reload') banner = { tone: 'warn', text: 'The game was updated. Reloading: your match will be right here.' };
  else if (updating === 'carry') banner = { tone: 'warn', text: 'The game was updated. Bringing your match along…' };
  else if (versionMismatch) banner = { tone: 'bad', text: 'The game was updated. Your opponent needs to refresh for the match to go on.' };
  else if (desync === 'persistent') banner = { tone: 'bad', text: "Your boards don't match — both players should refresh" };
  else if (rejectShown) banner = { tone: 'bad', text: 'The server refused a move — it was taken back' };
  else if (linkDown) banner = { tone: 'warn', text: 'Connection lost — reconnecting…' };
  else if (sendStuck) banner = { tone: 'warn', text: `Having trouble sending ${moves} — still trying` };
  else if (opponentAway && claim !== null)
    banner =
      claim > 0
        ? { tone: 'warn', text: `${opponentName ?? 'Your opponent'} has disconnected. If they’re not back in ${clock(claim)}, you can claim the win.` }
        : {
            tone: 'warn',
            text: `${opponentName ?? 'Your opponent'} hasn’t come back.`,
            button: { label: 'Claim the Win', press: () => useGameStore.getState().dispatch({ type: 'CLAIM_WIN', player: mySeat }) },
          };
  else if (opponentAway) banner = { tone: 'warn', text: `${opponentName ?? 'Your opponent'} has disconnected` };
  if (!banner) return null;

  return (
    <>
      {/* The countdown changes every second: keyed without it, so it doesn't pop in each time. */}
      <div key={banner.text.replace(/\d+:\d+/, '')} className={`net-banner net-tone-${banner.tone}`} role="status" aria-live={claim ? 'off' : 'polite'}>
        <i className="net-dot" aria-hidden="true" />
        <span>{banner.text}</span>
        {banner.button && (
          <button type="button" className="net-banner-button" onClick={banner.button.press}>
            {banner.button.label}
          </button>
        )}
      </div>
      {signingIn && signedOut && (
        <div className="pl">
          <Symbols />
          <AccountDialog forOnline midMatch onClose={() => setSigningIn(false)} />
        </div>
      )}
    </>
  );
}
