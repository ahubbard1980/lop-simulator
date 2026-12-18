import { useEffect, useState } from 'react';
import { useMultiplayerStore } from '../net/multiplayerStore';

// How an online match's connection is doing, in two places:
//  - NetStatusRows: a line in the sidebar's match info, always there online
//    ("Live", "Reconnecting…", "Sending 2 moves…") with the opponent's state;
//  - NetBanner: a pill at the top of the board, only for things that need
//    the player's attention (offline, opponent gone, versions differ, boards
//    disagree, a refused move).

type Tone = 'ok' | 'wait' | 'warn' | 'bad';

function useHealth(): { tone: Tone; label: string; detail: string } {
  const s = useMultiplayerStore();
  const queued = s.outbox.queued;
  const moves = `${queued} move${queued === 1 ? '' : 's'}`;
  if (!s.online)
    return { tone: 'bad', label: 'Offline', detail: queued ? `${moves} will send when you reconnect` : 'Moves will send when you reconnect' };
  if (s.versionMismatch) return { tone: 'bad', label: 'Version mismatch', detail: 'A different version is in play — both refresh; a game begun on an older version needs a new game' };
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

export function NetBanner() {
  const mySeat = useMultiplayerStore((s) => s.mySeat);
  const online = useMultiplayerStore((s) => s.online);
  const link = useMultiplayerStore((s) => s.link);
  const opponentOnline = useMultiplayerStore((s) => s.opponentOnline);
  const opponentName = useMultiplayerStore((s) => s.opponentName);
  const versionMismatch = useMultiplayerStore((s) => s.versionMismatch);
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
  let banner: { tone: Tone; text: string } | null = null;
  if (!online) banner = { tone: 'bad', text: queued ? `You're offline — ${moves} will send when you reconnect` : "You're offline — reconnecting when the network is back" };
  else if (versionMismatch) banner = { tone: 'bad', text: 'A different version is in play — both players should refresh. A game begun on an older version needs a new game.' };
  else if (desync === 'persistent') banner = { tone: 'bad', text: "Your boards don't match — both players should refresh" };
  else if (rejectShown) banner = { tone: 'bad', text: 'The server refused a move — it was taken back' };
  else if (linkDown) banner = { tone: 'warn', text: 'Connection lost — reconnecting…' };
  else if (sendStuck) banner = { tone: 'warn', text: `Having trouble sending ${moves} — still trying` };
  else if (opponentAway) banner = { tone: 'warn', text: `${opponentName ?? 'Your opponent'} has disconnected — waiting for them to return` };
  if (!banner) return null;

  return (
    <div key={banner.text} className={`net-banner net-tone-${banner.tone}`} role="status" aria-live="polite">
      <i className="net-dot" aria-hidden="true" />
      <span>{banner.text}</span>
    </div>
  );
}
