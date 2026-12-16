import { useEffect, useState } from 'react';
import type { Deck } from '../deck/types';
import { validateDeck } from '../deck/validate';
import { useAuthStore } from '../net/authStore';
import { watchRoomHandshake } from '../net/matchHandshake';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { createRoom, joinRoom } from '../net/rooms';
import { usePlayStore } from './playStore';

export type RoomAction = 'create' | 'join';

/**
 * Playing a friend over a room code: creating a room, joining one, and
 * waiting in it. Held by the setup screen rather than its panel, so on a
 * phone the room stays open while the setup sheet is closed.
 */
export function useOnlineRoom(deck: Deck | null, name: string) {
  const user = useAuthStore((s) => s.user);
  const mode = usePlayStore((s) => s.mode);
  const [action, setAction] = useState<RoomAction>('create');
  const [joinCode, setJoinCode] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const roomCode = useMultiplayerStore((s) => s.code);
  const waiting = useMultiplayerStore((s) => s.connectionStatus) === 'waiting';

  // Leaving this screen, or going back to Practice, while still waiting for
  // the other player cancels the room watch. Once the match is active this
  // screen unmounts too (the board replaces it) — the handshake must keep
  // running then: it's what hears in-place restarts and keeps this client in
  // step for the whole match. leaveNetGame ends it.
  useEffect(() => {
    if (mode === 'online') return;
    if (useMultiplayerStore.getState().connectionStatus === 'waiting') useMultiplayerStore.getState().reset();
  }, [mode]);
  useEffect(
    () => () => {
      if (useMultiplayerStore.getState().connectionStatus === 'waiting') useMultiplayerStore.getState().reset();
    },
    [],
  );
  useEffect(() => setError(null), [mode, action, deck]);

  const ready = !!deck && validateDeck(deck).valid && !working && (action === 'create' || !!joinCode.trim());

  const create = async () => {
    if (!deck || !ready || !user) return;
    setWorking(true);
    setError(null);
    try {
      const { roomId, code } = await createRoom(user.id, name, deck);
      useMultiplayerStore.getState().setSession({ roomId, code, isHost: true, mySeat: 'p1', connectionStatus: 'waiting' });
      watchRoomHandshake(roomId, 'p1', true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create a room.');
    } finally {
      setWorking(false);
    }
  };

  const join = async () => {
    const code = joinCode.trim();
    if (!deck || !ready || !user || !code) return;
    setWorking(true);
    setError(null);
    try {
      const result = await joinRoom(code, user.id, name, deck);
      if ('notFound' in result) {
        setError('No room with that code.');
        return;
      }
      if ('full' in result) {
        setError('That room already has two players.');
        return;
      }
      useMultiplayerStore
        .getState()
        .setSession({ roomId: result.roomId, code: code.toUpperCase(), isHost: false, mySeat: 'p2', connectionStatus: 'waiting' });
      watchRoomHandshake(result.roomId, 'p2', false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join that room.');
    } finally {
      setWorking(false);
    }
  };

  return {
    signedIn: !!user,
    action,
    setAction,
    joinCode,
    setJoinCode: (code: string) => setJoinCode(code.toUpperCase()),
    working,
    error,
    ready,
    waiting,
    roomCode,
    go: () => void (action === 'create' ? create() : join()),
    cancel: () => useMultiplayerStore.getState().reset(),
  };
}

export type OnlineRoom = ReturnType<typeof useOnlineRoom>;
