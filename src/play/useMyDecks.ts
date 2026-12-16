import { useCallback, useEffect, useMemo, useState } from 'react';
import { deleteDeck, listSavedDecks } from '../deck/storage';
import type { Deck } from '../deck/types';
import { useAuthStore } from '../net/authStore';
import { deleteCloudDeck, listCloudDecks } from '../net/cloudDecks';

export interface MyDeck {
  deck: Deck;
  /** In the account. Off: only in this browser (signed out, or never synced). */
  cloud: boolean;
}

/**
 * The player's saved decks: the ones in this browser under whoever is signed
 * in (or saved as a guest), plus the account's. A signed-in Save always
 * writes both, so a deck the account already has by name is listed once.
 *
 * Follows `user` rather than reading it once: Supabase restores the session a
 * moment after the page loads.
 */
export function useMyDecks(active = true) {
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? null;
  const [cloud, setCloud] = useState<Deck[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped after a save or delete, to read the browser's decks again.
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    setError(null);
    if (!active || !userId) {
      setCloud([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    listCloudDecks(userId)
      .then((decks) => !cancelled && setCloud(decks))
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : 'Could not load the decks in your account.'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [active, userId, version]);

  const decks = useMemo<MyDeck[]>(() => {
    void version;
    const onlyHere = listSavedDecks(userId).filter((d) => !cloud.some((c) => c.name === d.name));
    return [...onlyHere.map((deck) => ({ deck, cloud: false })), ...cloud.map((deck) => ({ deck, cloud: true }))].sort((a, b) =>
      a.deck.name.localeCompare(b.deck.name),
    );
  }, [cloud, userId, version]);

  // Deleting an account deck also clears the same-named copy in this browser,
  // or it would come straight back as one that was never synced.
  const remove = useCallback(
    async ({ deck, cloud: inAccount }: MyDeck) => {
      if (inAccount && userId) {
        await deleteCloudDeck(userId, deck.name);
        setCloud((list) => list.filter((d) => d.name !== deck.name));
      }
      deleteDeck(deck.name, userId);
      refresh();
    },
    [userId, refresh],
  );

  return { ownerId: userId, decks, loading, error, remove, refresh };
}

/** `base`, or `base 2`, `base 3`… if a deck already has the name (decks are saved by name). */
export function freeDeckName(base: string, taken: MyDeck[]): string {
  const names = new Set(taken.map((d) => d.deck.name));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}
