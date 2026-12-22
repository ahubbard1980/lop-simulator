import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import {
  choosingInitiative,
  gameDecided,
  hasSubmitted,
  matchWinner,
  otherPlayer,
  readyForNextGame,
  sideboarding,
  WINS_NEEDED,
  winsOf,
} from '../engine/match';
import type { Deck } from '../deck/types';
import type { GameState, MatchState, PlayerId } from '../engine/types';
import { buildNextGame } from '../match/nextGame';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { restartRoom } from '../net/rooms';
import { ASCEND_COLORS, ascendKind } from './ascendPalette';
import { throwDice } from './diceThrow';
import { SFX, hoverSoundFor, playSfx, preloadSfx } from '../audio/sfx';
import { MUSIC, holdMusic, useMusic } from '../audio/music';
import { GAME_VOLUME } from '../audio/volume';
import { prefersReducedMotion } from './landFlight';
import { LeylineBackdrop } from './LeylineBackdrop';
import { preloadLeylineBackdrop } from './leylineVideo';
import { useNetCatchingUp } from './revealState';
import { SideboardWindow } from './SideboardWindow';
import { VsScreen } from './VsScreen';
import { ZoneCorners } from './ZoneCorners';

// The best-of-three around each game (engine/match.ts):
//
//   game 1 opens → both dice thrown → the roll's winner gets the Initiative
//   window → mulligans → play → someone concedes (ButtonBar) → "Game 1: …
//   wins" banner → each player's sideboarding window → Submit Deck → board
//   indicators until both are in → next game: the loser gets the Initiative
//   window → … → at two wins, the match outro.
//
// Everything is read from the shared game state, so both players see the
// same flow online; the one thing that isn't a plain action is building the
// next game (useNextGameDriver below).

const ROUND_MS = 1750;
const SETTLE_MS = 2200;
const CHOICE_OUT_MS = 520;
const BANNER_MS = 2500;
const SB_CLOSE_MS = 420;

type Players = GameState['players'];

/** The current game's identity: when its opening state was built, and its number in the match. */
function useGameKey(): string | null {
  return useGameStore((s) => (s.baseState ? `${s.baseState.log[0]?.timestamp ?? 0}:${s.baseState.match?.game ?? 0}` : null));
}

function useMatchView() {
  const match = useGameStore((s) => s.state?.match);
  const players = useGameStore((s) => s.state?.players);
  const goldfish = useGameStore((s) => s.state?.mode === 'goldfish');
  const viewer = useUIStore((s) => s.activeViewer);
  return { match, players, goldfish, viewer };
}

const nameOf = (p: PlayerId, viewer: PlayerId, players: Players) => (p === viewer ? 'You' : players[p].name);

/** "You 1 – 0 Morgan", from the viewer's side. */
function scoreLine(m: MatchState, viewer: PlayerId, players: Players): string {
  const opp = otherPlayer(viewer);
  return `You ${winsOf(m, viewer)} – ${winsOf(m, opp)} ${players[opp].name}`;
}

/** Leaves the game (and the room, online) for the setup screen. */
function leaveMatch() {
  const mp = useMultiplayerStore.getState();
  if (mp.mySeat) mp.leaveNetGame();
  else useGameStore.getState().leaveGame();
}

/** A centre-line status pill, the same as the mulligan's (MulliganStatus). */
function StatusPill(props: { text: string; done?: boolean; seats?: { label: string; ready: boolean; state: string }[]; children?: ReactNode }) {
  const { text, done, seats, children } = props;
  return (
    <div className={`mulligan-status match-status${done ? ' is-done' : ''}`} role="status" aria-live="polite">
      <span className="mulligan-status-icon" aria-hidden="true">
        {done ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3h12M6 21h12" />
            <path d="M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9" />
          </svg>
        )}
      </span>
      <span className="mulligan-status-text">{text}</span>
      {seats && seats.length > 1 && (
        <span className="mulligan-status-seats">
          {seats.map((seat) => (
            <span key={seat.label} className={`mulligan-seat${seat.ready ? ' is-ready' : ''}`}>
              {seat.label}
              <i>{seat.state}</i>
            </span>
          ))}
        </span>
      )}
      {children}
      {!done && !children && (
        <span className="mulligan-status-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
    </div>
  );
}

// --- Who takes the Initiative --------------------------------------------

// Games whose opening dice have already been thrown in this tab — an undo,
// a restart of the same game or a re-render doesn't throw them again.
const thrownRolls = new Set<string>();

/** Holds the roll while the VS screen is up. */
function InitiativeFlow({ held }: { held: boolean }) {
  const { match, players, goldfish, viewer } = useMatchView();
  const key = useGameKey();
  const dispatch = useGameStore((s) => s.dispatch);
  const catchingUp = useNetCatchingUp();
  const choosing = choosingInitiative(match);
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<PlayerId | null>(null);
  const roll = match?.roll;

  useEffect(() => {
    preloadSfx(SFX.diceRoll);
    preloadSfx(SFX.initiativeOpen);
  }, []);

  useEffect(() => {
    setPicked(null);
    if (!choosing || catchingUp || !key || held) {
      setReady(false);
      return;
    }
    const timers: number[] = [];
    if (roll && !thrownRolls.has(key) && !prefersReducedMotion()) {
      thrownRolls.add(key);
      setReady(false);
      roll.forEach(([a, b], i) => {
        timers.push(
          window.setTimeout(
            () => {
              playSfx(SFX.diceRoll);
              throwDice([
                { id: `${key}:${i}:p1`, value: a, player: 'p1' },
                { id: `${key}:${i}:p2`, value: b, player: 'p2' },
              ]);
            },
            250 + i * ROUND_MS,
          ),
        );
      });
      timers.push(window.setTimeout(() => setReady(true), 250 + (roll.length - 1) * ROUND_MS + SETTLE_MS));
    } else {
      timers.push(window.setTimeout(() => setReady(true), 450));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [choosing, catchingUp, key, roll, held]);

  // The window itself (not the "… is choosing" pill the other seat sees
  // online) opens with a click.
  const opensWindow = choosing && ready && !!match && !!players && (match.chooser === viewer || goldfish);
  useEffect(() => {
    if (opensWindow) playSfx(SFX.initiativeOpen);
  }, [opensWindow]);

  if (!choosing || !ready || !match || !players) return null;

  const chooser = match.chooser;
  const me = chooser === viewer;
  const other = otherPlayer(chooser);
  const chooserName = players[chooser].name;
  const otherName = players[other].name;

  // Online, only the chooser decides; in Goldfish nobody sits in the other
  // seat, so you decide for both.
  if (!me && !goldfish) {
    return (
      <StatusPill
        text={match.game === 1 ? `${chooserName} won the roll — choosing who takes the Initiative` : `${chooserName} is choosing who takes the Initiative`}
      />
    );
  }

  const pick = (first: PlayerId) => {
    if (picked) return;
    setPicked(first);
    window.setTimeout(() => dispatch({ type: 'CHOOSE_INITIATIVE', player: viewer, first }), prefersReducedMotion() ? 0 : CHOICE_OUT_MS);
  };

  const last = roll?.[roll.length - 1];
  const ties = (roll?.length ?? 1) - 1;
  const kicker = match.game === 1 ? 'Game 1 · Roll for the Initiative' : `Game ${match.game} · ${scoreLine(match, viewer, players)}`;
  const title = match.game === 1 ? (me ? 'You won the roll' : `${chooserName} won the roll`) : me ? 'The choice is yours' : `${chooserName} chooses`;
  const sub =
    match.game === 1 && last
      ? `${nameOf('p1', viewer, players)} rolled ${last[0]} · ${nameOf('p2', viewer, players)} rolled ${last[1]}${ties ? ` (after ${ties === 1 ? 'a tie' : `${ties} ties`})` : ''}`
      : me
        ? `You lost game ${match.game - 1}, so you decide who acts first.`
        : `${chooserName} lost game ${match.game - 1}.`;
  const options: { first: PlayerId; title: string; desc: string; tone: 'take' | 'give' }[] = [
    {
      first: chooser,
      title: me ? 'Take the Initiative' : `${chooserName} takes it`,
      desc: me ? 'You act first on turn 1' : `${chooserName} acts first on turn 1`,
      tone: 'take',
    },
    {
      first: other,
      title: me ? `Give it to ${otherName}` : 'You take it',
      desc: me ? `${otherName} acts first on turn 1` : 'You act first on turn 1',
      tone: 'give',
    },
  ];

  return (
    <div className={`initiative-layer${picked ? ' is-leaving' : ''}`}>
      <div className="initiative-backdrop" />
      <div className="initiative-window" role="dialog" aria-modal="true" aria-label="Choose who takes the Initiative">
        <ZoneCorners className="zone-corners-flush" />
        <div className="initiative-crest" aria-hidden="true">
          <span className="initiative-crest-ring" />
          <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M24 5l4.2 12.8L41 22l-12.8 4.2L24 39l-4.2-12.8L7 22l12.8-4.2z" />
            <circle cx="24" cy="22" r="3.2" />
          </svg>
        </div>
        <span className="initiative-kicker">{kicker}</span>
        <h2 className="initiative-title">{title}</h2>
        <p className="initiative-sub">{sub}</p>
        {!me && <p className="initiative-note">No one sits in that seat in Goldfish — choose for it.</p>}
        <p className="initiative-question">Who takes the Initiative?</p>
        <div className="initiative-options" onPointerOver={hoverSoundFor}>
          {options.map((opt, i) => (
            <button
              key={opt.tone}
              type="button"
              className={`initiative-option is-${opt.tone}${picked === opt.first ? ' is-picked' : ''}`}
              style={{ animationDelay: `${0.32 + i * 0.09}s` }}
              onClick={() => pick(opt.first)}
              disabled={!!picked}
            >
              <span className="initiative-option-title">{opt.title}</span>
              <span className="initiative-option-desc">{opt.desc}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// --- The end of a game, sideboarding, and the end of the match ------------

function GameBanner({ match, viewer, players }: { match: MatchState; viewer: PlayerId; players: Players }) {
  const winner = match.winners[match.winners.length - 1];
  const conceded = match.conceded ?? otherPlayer(winner);
  const how = match.left ? 'left' : 'conceded';
  return (
    <div className={`game-banner${winner === viewer ? ' is-won' : ' is-lost'}`} role="status" aria-live="polite">
      <div className="game-banner-band">
        <span className="game-banner-kicker">Game {match.game}</span>
        <h2 className="game-banner-title">{winner === viewer ? 'You win' : `${players[winner].name} wins`}</h2>
        <span className="game-banner-sub">{conceded === viewer ? `You ${how}` : `${players[conceded].name} ${how}`}</span>
        <span className="game-banner-score">{scoreLine(match, viewer, players)}</span>
      </div>
    </div>
  );
}

/** Each half of the board says whether its player is still sideboarding. */
function SeatBadges({ match, viewer }: { match: MatchState; viewer: PlayerId }) {
  const seats: { p: PlayerId; half: 'top' | 'bottom' }[] = [
    { p: otherPlayer(viewer), half: 'top' },
    { p: viewer, half: 'bottom' },
  ];
  return (
    <>
      {seats
        .filter(({ p }) => match.decks[p] !== null)
        .map(({ p, half }) => {
          const done = hasSubmitted(match, p);
          return (
            <div key={p} className={`match-seat-badge is-${half}${done ? ' is-ready' : ''}`} aria-hidden="true">
              <span className="match-seat-badge-icon">
                {done ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 7h11M4 12h16M4 17h8" />
                    <path d="M17 14l3 3-3 3" />
                  </svg>
                )}
              </span>
              {done ? 'Deck submitted' : 'Sideboarding'}
            </div>
          );
        })}
    </>
  );
}

const SPARK_COUNT = 42;

/**
 * Triumph in a Flash, for the match's winner: from its start, alone (the
 * board's music holds until the Victory screen closes). Its level sits a
 * touch over the board's music (GAME_VOLUME * 0.45 for a track ~1.7x as
 * loud), so the win lands.
 */
export function VictoryMusic() {
  useMusic(MUSIC.victory, GAME_VOLUME * 0.85, { fromStart: true, solo: true });
  useEffect(() => holdMusic(), []);
  return null;
}

function MatchOutro({ match, viewer, players, onDismiss }: { match: MatchState; viewer: PlayerId; players: Players; onDismiss: () => void }) {
  const champion = matchWinner(match)!;
  const won = champion === viewer;
  const opp = otherPlayer(viewer);
  const lordAffinity = useGameStore((s) =>
    s.state ? Object.values(s.state.cards).find((c) => c.zone === 'nexusLord' && c.owner === champion)?.affinity : undefined,
  );
  const kind = ascendKind(lordAffinity);
  const color = kind ? ASCEND_COLORS[kind].glow : '#ffd66b';
  const sparkColors = kind ? ASCEND_COLORS[kind].particles : ['#ffe08a', '#fff1c2', '#f5c542'];
  const sparks = useMemo(
    () =>
      Array.from({ length: SPARK_COUNT }, (_, i) => {
        const angle = (i / SPARK_COUNT) * Math.PI * 2 + Math.random() * 0.4;
        const dist = 180 + Math.random() * 320;
        return {
          '--sx': `${Math.cos(angle) * dist}px`,
          '--sy': `${Math.sin(angle) * dist * 0.72}px`,
          '--spark': i % 3 === 0 ? '#fff4cf' : sparkColors[i % sparkColors.length],
          '--size': `${3 + Math.random() * 5}px`,
          animationDelay: `${0.55 + Math.random() * 0.5}s`,
          animationDuration: `${1.3 + Math.random() * 1.1}s`,
        } as CSSProperties;
      }),
    // Once per outro.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return createPortal(
    <div className="match-outro" style={{ '--outro': color } as CSSProperties}>
      {won && <VictoryMusic />}
      <div className="match-outro-backdrop" />
      <LeylineBackdrop />
      <div className="match-outro-sparks" aria-hidden="true">
        {sparks.map((style, i) => (
          <i key={i} style={style} />
        ))}
      </div>
      <div className="match-outro-card" role="dialog" aria-modal="true" aria-label="Match result">
        <ZoneCorners className="zone-corners-flush" />
        <span className="match-outro-kicker">Match complete</span>
        <h1 className="match-outro-title">{won ? 'Victory' : 'Defeat'}</h1>
        <p className="match-outro-sub">{match.left
            ? won
              ? `${players[opp].name} left, so the match is yours`
              : `You were away too long, so ${players[champion].name} claimed the match`
            : won
              ? 'You win the match'
              : `${players[champion].name} wins the match`}</p>
        <div className="match-outro-score">
          <span className={`match-outro-side${champion === viewer ? ' is-champ' : ''}`}>
            <b>{winsOf(match, viewer)}</b>
            You
          </span>
          <span className="match-outro-dash">–</span>
          <span className={`match-outro-side${champion === opp ? ' is-champ' : ''}`}>
            <b>{winsOf(match, opp)}</b>
            {players[opp].name}
          </span>
        </div>
        <ol className="match-outro-games">
          {match.winners.map((w, i) => (
            <li key={i} className={w === viewer ? 'is-won' : 'is-lost'} style={{ animationDelay: `${1.1 + i * 0.12}s` }}>
              <span>Game {i + 1}</span>
              <b>{w === viewer ? 'You' : players[w].name}</b>
            </li>
          ))}
        </ol>
        <div className="match-outro-actions">
          <button type="button" className="btn-gold btn-ornate" onClick={leaveMatch}>
            Leave Match
          </button>
          <button type="button" className="match-outro-ghost" onClick={onDismiss}>
            View Board
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

type EndStage = 'none' | 'banner' | 'sideboard' | 'outro' | 'dismissed';

function GameEndFlow() {
  const { match, players, viewer } = useMatchView();
  const key = useGameKey();
  const dispatch = useGameStore((s) => s.dispatch);
  const catchingUp = useNetCatchingUp();
  const decided = !!match && gameDecided(match);
  const champion = match ? matchWinner(match) : null;
  const myDeck: Deck | null = match?.decks[viewer] ?? null;
  const mustBoard = !!match && sideboarding(match) && !!myDeck && !hasSubmitted(match, viewer);
  const [stage, setStage] = useState<EndStage>('none');
  const [closing, setClosing] = useState(false);
  // Whether the game had ended as of the last time this looked — so a game
  // that ends in front of you gets the banner, and one that had already
  // ended when you arrived (a refresh, a catch-up) goes straight on.
  const seenDecided = useRef<boolean | null>(null);
  const after: EndStage = champion ? 'outro' : mustBoard ? 'sideboard' : 'none';
  const afterRef = useRef(after);
  afterRef.current = after;

  // A deck submitted for a game that was already over, then taken back
  // (Goldfish undo), reopens the window. Runs before the effect below
  // updates seenDecided, so a game ending this very moment doesn't count.
  const wasMustBoard = useRef(mustBoard);
  useEffect(() => {
    const was = wasMustBoard.current;
    wasMustBoard.current = mustBoard;
    if (mustBoard && !was && seenDecided.current) setStage('sideboard');
  }, [mustBoard]);

  useEffect(() => {
    const was = seenDecided.current;
    seenDecided.current = decided;
    if (!decided) {
      setStage('none');
      setClosing(false);
      return;
    }
    if (was === false && !catchingUp && !prefersReducedMotion()) {
      setStage('banner');
      const t = window.setTimeout(() => setStage(afterRef.current), BANNER_MS);
      return () => window.clearTimeout(t);
    }
    setStage((st) => (st === 'none' ? afterRef.current : st));
    // Only a game ending (or a new game) moves this on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decided, key]);

  if (!match || !players) return null;

  const submit = (deck: Deck) => {
    dispatch({ type: 'SUBMIT_DECK', player: viewer, deck });
    setClosing(true);
    window.setTimeout(() => {
      setStage('none');
      setClosing(false);
    }, SB_CLOSE_MS);
  };

  const between = sideboarding(match) && stage !== 'banner' && stage !== 'sideboard';
  const opp = otherPlayer(viewer);
  const allIn = readyForNextGame(match);
  const waitingOn = (['p1', 'p2'] as PlayerId[]).filter((p) => !hasSubmitted(match, p));
  const seats =
    match.decks.p1 && match.decks.p2
      ? [viewer, opp].map((p) => ({
          label: nameOf(p, viewer, players),
          ready: hasSubmitted(match, p),
          state: hasSubmitted(match, p) ? 'ready' : 'sideboarding',
        }))
      : undefined;

  return (
    <>
      {stage === 'banner' && <GameBanner match={match} viewer={viewer} players={players} />}
      {stage === 'sideboard' && myDeck && (
        <SideboardWindow
          key={key ?? 'sb'}
          deck={myDeck}
          nextGame={match.game + 1}
          score={scoreLine(match, viewer, players)}
          closing={closing}
          onSubmit={submit}
        />
      )}
      {between && (
        <>
          <SeatBadges match={match} viewer={viewer} />
          <StatusPill
            done={allIn}
            seats={allIn ? undefined : seats}
            text={
              allIn
                ? `Both decks are in — game ${match.game + 1} is starting`
                : waitingOn.includes(viewer)
                  ? `Sideboarding for game ${match.game + 1}`
                  : `Waiting for ${players[waitingOn[0]].name} to finish sideboarding`
            }
          />
        </>
      )}
      {stage === 'outro' && <MatchOutro match={match} viewer={viewer} players={players} onDismiss={() => setStage('dismissed')} />}
      {stage === 'dismissed' && champion && (
        <StatusPill done text={`Match over — ${champion === viewer ? 'you win' : `${players[champion].name} wins`} ${winsOf(match, champion)}–${winsOf(match, otherPlayer(champion))}`}>
          <span className="match-status-actions">
            <button type="button" onClick={() => setStage('outro')}>
              Results
            </button>
            <button type="button" onClick={leaveMatch}>
              Leave
            </button>
          </span>
        </StatusPill>
      )}
    </>
  );
}

// --- Dealing the next game -------------------------------------------------

/**
 * Once both decks are in, builds the next game. Goldfish starts it here;
 * online, the host publishes it as the room's next game epoch (the guest
 * too, a few seconds later, if the host hasn't — only one publish can win,
 * rooms.ts's restartRoom compares the epoch), and both boards follow the
 * room there like any restart.
 */
function useNextGameDriver() {
  const netMode = useGameStore((s) => s.netMode);
  const ready = useGameStore((s) => readyForNextGame((s.netMode ? s.confirmedState : s.state)?.match));
  const isHost = useMultiplayerStore((s) => s.isHost);
  const epoch = useMultiplayerStore((s) => s.gameEpoch);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let timer = 0;
    let failures = 0;
    // Built once and re-sent as is on a retry, so every attempt publishes
    // the same shuffle.
    let next: GameState | null = null;

    const attempt = async () => {
      if (cancelled) return;
      const g = useGameStore.getState();
      const prev = g.netMode ? g.confirmedState : g.state;
      if (!prev || !g.baseState || !readyForNextGame(prev.match)) return;
      if (!next) {
        try {
          next = buildNextGame(prev, g.baseState);
        } catch (err) {
          // The same inputs fail the same way every time — no point retrying.
          console.error('Could not build the next game of the match:', err);
          return;
        }
      }
      if (!g.netMode) {
        g.startGameFromState(next, false);
        return;
      }
      const mp = useMultiplayerStore.getState();
      if (!mp.roomId || mp.gameEpoch !== epoch) return;
      try {
        // false: the other client published first — its game arrives on the
        // room channel (or the handshake's epoch poll) like any restart.
        await restartRoom(mp.roomId, next, epoch);
      } catch (err) {
        // A dropped request must not leave both players on "game N is
        // starting" for good: keep trying until it lands, the other client's
        // does, or this game is left behind.
        if (cancelled) return;
        failures += 1;
        console.warn(`Could not start the next game (attempt ${failures}), retrying:`, err);
        timer = window.setTimeout(attempt, Math.min(1500 * failures, 8000));
      }
    };

    // Online, the host publishes; the guest steps in only if the host's
    // game hasn't shown up (closed tab, throttled background tab, offline).
    timer = window.setTimeout(attempt, netMode ? (isHost ? 500 : 4500) : 1100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ready, netMode, isHost, epoch]);
}

// Matches whose VS screen has already played in this tab — an undo or a
// re-render doesn't bring it back.
const vsShown = new Set<string>();

/** The match's opening VS screen: game 1, before the Initiative is chosen. */
function useVsScreen() {
  const key = useGameKey();
  const { match, players, goldfish, viewer } = useMatchView();
  const cards = useGameStore((s) => s.state?.cards);
  const catchingUp = useNetCatchingUp();
  const [, setShown] = useState(0);
  const showing = !!key && !!players && !!cards && match?.game === 1 && choosingInitiative(match) && !catchingUp && !vsShown.has(key);
  const screen =
    showing && players && cards ? (
      <VsScreen
        key={key}
        players={players}
        cards={cards}
        viewer={viewer}
        goldfish={goldfish}
        onDone={() => {
          vsShown.add(key);
          setShown((n) => n + 1);
        }}
      />
    ) : null;
  return { showing, screen };
}

export function MatchFlow() {
  const hasMatch = useGameStore((s) => !!s.state?.match);
  const vs = useVsScreen();
  // At match point, start fetching the end-of-match backdrop so it's ready when it's needed.
  const matchPoint = useGameStore((s) => {
    const m = s.state?.match;
    return !!m && (['p1', 'p2'] as PlayerId[]).some((p) => winsOf(m, p) + 1 >= WINS_NEEDED);
  });
  useEffect(() => {
    if (matchPoint) preloadLeylineBackdrop();
  }, [matchPoint]);
  useNextGameDriver();
  if (!hasMatch) return null;
  return (
    <>
      {vs.screen}
      <InitiativeFlow held={vs.showing} />
      <GameEndFlow />
    </>
  );
}
