import type { GameState, OnlineRules, PlayerId } from '../engine/types';
import { getUniversalCardIndex } from '../deck/cardPool';
import { expandDeckToTemplates } from '../deck/instantiate';
import { buildInitialStateFromCardLists } from '../engine/initialState';
import { startMatch } from '../engine/match';
import { reduceLog } from '../engine/reducer';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { stateChecksum } from '../engine/checksum';
import { sameRules } from '../engine/cardData';
import { reportError } from '../report';
import { onLatestBuild } from './appVersion';
import { savedMatch, saveMatch } from './matchSave';
import { useMultiplayerStore } from './multiplayerStore';
import { publishInitialState, restartRoom, fetchRoom, fetchRoomByCode, type RoomRow } from './rooms';
import { createInbox, createOutbox, fetchEpochRows, type Inbox, type Outbox, type RoomActionRow } from './roomActions';
import { openRoomFeed } from './roomFeed';
import { startMatchSync, type Checkpoint, type MatchSync, type Verdict } from './matchSync';
import { recordResult } from './matchResult';
import { useAuthStore } from './authStore';
import { needSignIn } from './supabaseClient';

// Shared by tryBuild (first-ever build) and restartNetGame (an in-place
// restart later) — both need "fresh card instances from this room's saved
// decks," they just publish the result to the room differently.
function buildFreshState(room: RoomRow, index: ReturnType<typeof getUniversalCardIndex>): GameState {
  if (!room.p1_deck || !room.p2_deck) throw new Error('Room is missing deck data.');
  const p1 = expandDeckToTemplates(room.p1_deck, index);
  const p2 = expandDeckToTemplates(room.p2_deck, index);
  // Game 1 of a fresh best-of-three, from the decks the players joined with.
  return startMatch(
    buildInitialStateFromCardLists({
      p1Name: room.p1_name ?? 'Player 1',
      p2Name: room.p2_name ?? 'Player 2',
      p1LordTemplate: p1.lordTemplate,
      p1Cards: p1.cards,
      p2LordTemplate: p2.lordTemplate,
      p2Cards: p2.cards,
    }),
    { p1: room.p1_deck, p2: room.p2_deck },
  );
}

const toConfirmed = (rows: RoomActionRow[]) => rows.map((r) => ({ seq: r.id, action: r.action }));

/** How long after a move the match is saved in this browser (matchSave.ts). */
const SAVE_MS = 1500;
/** How often to look again at a match between two versions. */
const SETTLE_EVERY_MS = 5000;
/** An update is fetched by reloading at most this often, in case it doesn't help. */
const RELOAD_GAP_MS = 60_000;
const RELOADED_KEY = 'lop.reloadedAt';
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const WAIT_POLL_MS = 6000;
const WAIT_POLL_LIVE_MS = 20_000;
const RESYNC_MIN_GAP_MS = 15_000;
const PERSISTENT_WINDOW_MS = 60_000;

// Shared by both the create/join flow (play/useOnlineRoom.ts) and a page-refresh
// rejoin (App.tsx reading ?room=CODE) — one place owns "watch this room
// until a match is ready, then keep this client in step with it," so both
// callers get the same behaviour.
//
// It lives until the player leaves (multiplayerStore's leaveNetGame/reset
// run the teardown registered below) — not until the setup screen that
// started it unmounts, which happens the moment the board appears. (It used
// to be torn down right there, so a client that had created or joined the
// room in this session never heard a later in-place restart; only one that
// had refreshed into the room did.)
//
// It listens to the room from the start (roomFeed.ts): the opponent's moves,
// and that the room changed (someone joined, a new game_epoch + initial_state).
// Once attached it runs three more things:
//  - inbox (roomActions.ts): every confirmed row of the current game, once;
//  - outbox (roomActions.ts): my moves, in order, retried until written;
//  - matchSync.ts: opponent presence, and board fingerprints compared
//    between the two clients — a mismatch rebuilds from the server.
export function watchRoomHandshake(roomId: string, mySeat: PlayerId, isHost: boolean): () => void {
  let built = false;
  let attached = false;
  let stopped = false;
  // 0 = "haven't attached yet" — lower than any real game_epoch (they start
  // at 1), so nothing counts as a restart before the first attach.
  let currentEpoch = 0;
  needSignIn(true);
  const index = getUniversalCardIndex();
  const mp = () => useMultiplayerStore.getState();
  const game = () => useGameStore.getState();
  const cleanups: (() => void)[] = [];

  let inbox: Inbox | null = null;
  let outbox: Outbox | null = null;
  let sync: MatchSync | null = null;

  // --- Board fingerprints -------------------------------------------------
  // Keyed by where in the game they were taken: epoch, how many confirmed
  // actions, and the sum of their server ids (two clients holding different
  // sets of rows never share a key, so only like is compared with like).
  const myHashes = new Map<string, string>();
  let lastResyncAt = 0;
  let resyncing = false;

  const keyOf = (cp: { epoch: number; count: number; sum: number }) => `${cp.epoch}:${cp.count}:${cp.sum}`;

  const checkpoint = (): Omit<Checkpoint, 'seat' | keyof OnlineRules> | null => {
    const g = game();
    if (!attached || !g.confirmedState) return null;
    const log = g.confirmedLog;
    const point = {
      epoch: currentEpoch,
      seq: log.length ? log[log.length - 1].seq : 0,
      count: log.length,
      sum: log.reduce((n, r) => (n + r.seq) % 2147483647, 0),
    };
    const key = keyOf(point);
    let hash = myHashes.get(key);
    if (!hash) {
      hash = stateChecksum(g.confirmedState);
      myHashes.set(key, hash);
      if (myHashes.size > 64) myHashes.delete(myHashes.keys().next().value as string);
    }
    return { ...point, hash };
  };

  // Nothing is sent, or done on this board, while either side is on another
  // version, or before this client has the whole game so far (a move made on
  // a board still catching up would be made on the wrong one).
  const hold = () => game().setNetBlocked(reasons.size > 0 || !mp().synced);

  /** Either side on another version: say so, and see to it (settleVersions). */
  const reasons = new Set<string>();
  const mismatch = (why: 'opponent' | 'game', on: boolean) => {
    if (on) reasons.add(why);
    else reasons.delete(why);
    mp().setSession({ versionMismatch: reasons.size > 0, ...(reasons.size ? {} : { updating: null }) });
    hold();
    if (reasons.size) void settleVersions();
  };

  // --- Updates during a match ------------------------------------------------
  // The site was updated since the match began, and one of the two players has
  // refreshed into the new version. Whoever is behind reloads to get it too;
  // then the match itself, which began under the old rules, is carried over.

  /** The match as it stands, kept in this browser (matchSave.ts). */
  const save = () => {
    const g = game();
    // Not one replayed by rules it wasn't played by, or not all here yet.
    if (!attached || stopped || reasons.has('game') || !mp().synced || !g.confirmedState) return;
    saveMatch({ roomId, epoch: currentEpoch, actions: g.confirmedLog.map((r) => r.action.id), state: g.confirmedState });
  };
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const saveSoon = () => {
    saveTimer ??= setTimeout(() => {
      saveTimer = null;
      save();
    }, SAVE_MS);
  };

  /**
   * Carries a match begun under other rules on under these: the board as it
   * last stood under the old ones, with any moves made since, becomes the
   * start of a new epoch. The other player gets it like any restart. If both
   * do this at once, only one counts (rooms.ts's restartRoom).
   */
  const carryOver = async () => {
    const epoch = currentEpoch;
    const saved = savedMatch(roomId, epoch);
    if (!saved) return; // The other player's browser may have it.
    mp().setSession({ updating: 'carry' });
    // Moves they'd already made may still be on their way in.
    let rows = await fetchEpochRows(roomId, epoch);
    for (let i = 0; i < 5; i++) {
      await wait(1500);
      const now = await fetchEpochRows(roomId, epoch);
      const settled = now.length === rows.length;
      rows = now;
      if (settled) break;
    }
    if (stopped || currentEpoch !== epoch || !reasons.has('game')) return;
    const had = new Set(saved.actions);
    const since = rows.map((r) => r.action).filter((a) => !had.has(a.id) && had.add(a.id));
    const state = reduceLog(saved.state, since);
    const line = {
      id: `log_carried_${epoch + 1}`,
      timestamp: Date.now(),
      player: null,
      message: 'The game was updated. The match carries on from here.',
      kind: 'action' as const,
    };
    await restartRoom(roomId, { ...state, log: [...state.log, line] }, epoch);
    await refreshRoom();
  };

  let settling = false;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  const settleVersions = async () => {
    if (settling || stopped) return;
    settling = true;
    try {
      const latest = await onLatestBuild();
      if (stopped || !reasons.size) return;
      if (latest === false) {
        const last = Number(sessionStorage.getItem(RELOADED_KEY) ?? 0);
        // Moves still going out go first.
        if (Date.now() - last < RELOAD_GAP_MS || (outbox?.queued() ?? 0) > 0) return;
        mp().setSession({ updating: 'reload' });
        await wait(2500);
        if (stopped || !reasons.size) return;
        save();
        sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
        window.location.reload();
      } else if (latest && reasons.has('game')) {
        await carryOver();
      }
    } catch (error) {
      reportError('carrying the match over', error);
    } finally {
      settling = false;
      if (!stopped && reasons.size && !settleTimer) {
        settleTimer = setTimeout(() => {
          settleTimer = null;
          if (reasons.size) void settleVersions();
        }, SETTLE_EVERY_MS);
      }
    }
  };
  cleanups.push(() => {
    if (saveTimer) clearTimeout(saveTimer);
    if (settleTimer) clearTimeout(settleTimer);
  });

  /** Rebuild the game from the server: the room's initial state and every confirmed row. */
  const hardResync = async () => {
    if (resyncing || stopped) return;
    resyncing = true;
    const now = Date.now();
    const recent = now - lastResyncAt < PERSISTENT_WINDOW_MS && lastResyncAt > 0;
    lastResyncAt = now;
    mp().setSession({ desync: recent ? 'persistent' : 'repairing' });
    try {
      const room = await fetchRoom(roomId);
      if (stopped || !room?.initial_state) return;
      if (room.game_epoch !== currentEpoch) {
        applyRoomState(room);
        return;
      }
      const rows = await fetchEpochRows(roomId, room.game_epoch);
      if (stopped || room.game_epoch !== currentEpoch) return;
      game().resetNetGame(room.initial_state, toConfirmed(rows));
      inbox?.markSeen(rows.map((r) => r.id));
      myHashes.clear();
      if (!recent) mp().setSession({ desync: 'none' });
      sync?.nudge(true); // so the other side compares with this one too
    } catch {
      /* the next mismatching checkpoint tries again */
    } finally {
      resyncing = false;
    }
  };

  const onCheckpoint = (cp: Checkpoint): Verdict => {
    mismatch('opponent', !sameRules(cp));
    // Different rules give different boards: nothing to compare, and nothing a resync would fix.
    if (!attached || reasons.size) return 'unknown';
    if (cp.epoch > currentEpoch) {
      // They're on a newer game: this client missed a restart.
      void refreshRoom();
      return 'unknown';
    }
    if (cp.epoch < currentEpoch) return 'they are behind';
    const mine = checkpoint();
    if (!mine) return 'unknown';
    if (cp.count > mine.count || cp.seq > mine.seq || (cp.count === mine.count && cp.sum !== mine.sum)) {
      inbox?.reconcile(); // they've seen rows I haven't
      return 'unknown';
    }
    // Compare only if I've been at exactly their point (same rows).
    const myHash = myHashes.get(keyOf(cp));
    if (!myHash) return 'they are behind';
    if (myHash === cp.hash) {
      if (mp().desync !== 'none') mp().setSession({ desync: 'none' });
      return cp.count === mine.count ? 'same' : 'they are behind';
    }
    if (Date.now() - lastResyncAt >= RESYNC_MIN_GAP_MS) void hardResync();
    return 'differs';
  };

  // --- Game state ----------------------------------------------------------

  // Points the local engine store at whatever this room's current
  // initial_state/game_epoch is. Used both for the very first attach and
  // for every later in-place restart (same room, fresh board, epoch bumped)
  // — restarting online can't just reuse engine/store.ts's local-only
  // restartSameDecks, since each client would reset to its own cached
  // baseState independently instead of both agreeing on one board.
  const applyRoomState = (room: RoomRow) => {
    currentEpoch = room.game_epoch;
    myHashes.clear();
    const opponentName = mySeat === 'p1' ? room.p2_name : room.p1_name;
    mp().setSession({ gameEpoch: room.game_epoch, synced: false, desync: 'none', rejectedMove: null });
    game().startGameFromState(room.initial_state!, true);
    game().setRemoteSink((action) => outbox?.send(action));
    // A game begun on another version replays differently here (after the reset, which clears it).
    mismatch('game', !sameRules(room.initial_state?.online));
    useUIStore.getState().setActiveViewer(mySeat);
    mp().setSession({ connectionStatus: 'active', opponentName });
    inbox?.reconcile(); // a new game: fetch whatever's already been played in it
  };

  const tryAttach = (room: RoomRow) => {
    if (attached || stopped || !room.initial_state) return;
    attached = true;

    outbox = createOutbox({
      roomId,
      getEpoch: () => mp().gameEpoch,
      onStatus: (status) => mp().setSession({ outbox: status }),
      onRejected: (ids, message) => {
        game().dropPending(ids);
        mp().setSession({ rejectedMove: message });
        console.warn('A move was refused by the server and taken back:', message);
      },
      onWritten: (rows, again) => {
        inbox?.take(rows);
        if (again) inbox?.reconcile();
      },
    });
    cleanups.push(() => outbox?.stop());

    applyRoomState(room);

    inbox = createInbox({
      roomId,
      getEpoch: () => mp().gameEpoch,
      isLive: feed.isLive,
      onRows: (rows) => {
        game().applyConfirmedRows(toConfirmed(rows));
        sync?.nudge();
        saveSoon();
        if (!reasons.has('game')) recordResult(roomId, currentEpoch, game().confirmedState);
      },
      onNewGame: () => void refreshRoom(),
      onCaughtUp: (epoch) => {
        if (epoch !== currentEpoch || mp().synced) return;
        // A moment later, not in the same breath as the moves it caught up
        // on: what's drawn for those must still see it as catching up.
        setTimeout(() => {
          if (stopped || epoch !== currentEpoch) return;
          mp().setSession({ synced: true });
          hold();
          saveSoon();
        });
      },
    });
    cleanups.push(() => inbox?.stop());
    inbox.reconcile();

    sync = startMatchSync({
      roomId,
      seat: mySeat,
      getCheckpoint: checkpoint,
      onPresence: ({ opponentOnline, opponentRules }) => {
        mp().setSession({ opponentOnline });
        mismatch('opponent', opponentRules !== null && !sameRules(opponentRules));
      },
      onCheckpoint,
      onOpponentJoined: () => inbox?.reconcile(),
    });
    cleanups.push(() => sync?.stop());

    // The browser's own connectivity: show it, and send the moment it's back.
    const onOnline = () => {
      mp().setSession({ online: true });
      outbox?.retryNow();
    };
    const onOffline = () => mp().setSession({ online: false });
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    mp().setSession({ online: navigator.onLine });
    // Closing or reloading with moves still unsent would lose them.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if ((outbox?.queued() ?? 0) > 0) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', save);
    cleanups.push(() => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', save);
    });

    const url = new URL(window.location.href);
    url.searchParams.set('room', room.code);
    window.history.replaceState({}, '', url.toString());
  };

  // A newer game_epoch on the room row: someone pressed "Start New Game".
  // Strictly newer only — two fetches of the room can come back out of order,
  // and treating any *different* epoch as a restart would roll the board back
  // to the previous game.
  const tryRestart = (room: RoomRow) => {
    if (!attached || stopped || !room.initial_state || room.game_epoch <= currentEpoch) return;
    applyRoomState(room);
  };

  const refreshRoom = async () => {
    try {
      const room = await fetchRoom(roomId);
      if (room) onRoom(room);
    } catch {
      /* the next poll or event tries again */
    }
  };

  let buildRetry: ReturnType<typeof setTimeout> | null = null;
  const tryBuild = async (room: RoomRow) => {
    if (!isHost || built || stopped || room.status !== 'waiting' || !room.p1_deck || !room.p2_deck) return;
    built = true;
    try {
      // Conditional on the room still waiting (rooms.ts) — if another of the
      // host's tabs got there first, this matches nothing and the room row
      // brings that board instead.
      await publishInitialState(roomId, buildFreshState(room, index));
      void refreshRoom();
    } catch {
      // Keep trying rather than leaving both players on "Waiting…" until
      // some unrelated room update happens to come along.
      built = false;
      if (buildRetry || stopped) return;
      buildRetry = setTimeout(() => {
        buildRetry = null;
        void refreshRoom();
      }, 3000);
    }
  };
  cleanups.push(() => {
    if (buildRetry) clearTimeout(buildRetry);
  });

  const onRoom = (room: RoomRow) => {
    if (stopped) return;
    tryAttach(room);
    tryRestart(room);
    void tryBuild(room);
  };

  const feed = openRoomFeed({
    roomId,
    seat: mySeat,
    onMoves: (rows) => inbox?.take(rows),
    onRoom: () => {
      void refreshRoom();
      inbox?.reconcile();
    },
    onLink: (link) => mp().setSession({ link }),
    // Whatever happened while not listening. In a match, the check for missed
    // moves sees a new game too.
    onReady: () => {
      if (attached) inbox?.reconcile();
      else void refreshRoom();
    },
  });
  cleanups.push(() => feed.stop());
  void refreshRoom(); // no need to wait for the channel to see what's there already
  // Signed out and in again: the channel was joined as whoever that was.
  cleanups.push(
    useAuthStore.subscribe((now, before) => {
      if (now.user && now.user.id !== before.user?.id) feed.retry();
    }),
  );
  // Until the match starts, look now and then too: one message lost would
  // otherwise leave both players waiting for good.
  let waitPoll: ReturnType<typeof setTimeout>;
  const waitSoon = () => {
    waitPoll = setTimeout(
      () => {
        if (attached || stopped) return;
        if (document.visibilityState === 'visible') void refreshRoom();
        waitSoon();
      },
      (feed.isLive() ? WAIT_POLL_LIVE_MS : WAIT_POLL_MS) * (0.8 + Math.random() * 0.4),
    );
  };
  waitSoon();
  const onVisible = () => {
    if (!attached && document.visibilityState === 'visible') void refreshRoom();
  };
  document.addEventListener('visibilitychange', onVisible);
  cleanups.push(() => {
    clearTimeout(waitPoll);
    document.removeEventListener('visibilitychange', onVisible);
  });

  const teardown = () => {
    if (stopped) return;
    stopped = true;
    needSignIn(false);
    cleanups.splice(0).forEach((fn) => fn());
  };
  useMultiplayerStore.getState().addUnsubscriber(teardown);
  return teardown;
}

// Restarts an active online match in place — same room, same code, both
// players' boards reset together — instead of the old behavior of leaving
// the room entirely back to the setup screen. Either seated player can
// trigger it (matches how Pass Action/Initiative etc. are already
// unrestricted); both clients hear the room changed via
// their own running watchRoomHandshake and reset through tryRestart above.
// If both press it at once, only one restart happens (rooms.ts's
// compare-and-swap) — the other press finds the epoch already moved on.
export async function restartNetGame(roomId: string): Promise<void> {
  const room = await fetchRoom(roomId);
  if (!room) throw new Error('Room not found.');
  const index = getUniversalCardIndex();
  const state = buildFreshState(room, index);
  await restartRoom(roomId, state, room.game_epoch);
}

// For ?room=CODE on load: only resolves to a seat if the signed-in user
// already occupies one in that room (created/joined earlier, e.g. before a
// refresh) — never lets a stranger with a stale/guessed link silently seat
// themselves via the URL alone.
export async function resolveRejoin(code: string, userId: string): Promise<{ roomId: string; mySeat: PlayerId; isHost: boolean } | null> {
  const room = await fetchRoomByCode(code);
  if (!room) return null;
  if (room.p1_user_id === userId) return { roomId: room.id, mySeat: 'p1', isHost: room.host_user_id === userId };
  if (room.p2_user_id === userId) return { roomId: room.id, mySeat: 'p2', isHost: room.host_user_id === userId };
  return null;
}
