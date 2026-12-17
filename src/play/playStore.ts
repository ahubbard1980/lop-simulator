import { create } from 'zustand';
import type { Deck } from '../deck/types';
import { withCurrentLord } from '../deck/storage';
import { FIRST_LORD, lordByName, lordBySlug } from './lords';

// What's chosen on the setup screen. It lives outside the screen so it's all
// still there after a game, after a trip to the Deck Builder, and (for this
// tab) after signing in with Google, Discord or Twitch, which reloads the page.
// The last Lord is remembered for the next visit too.

export type PlayMode = 'practice' | 'online';
export type DeckSource = 'starter' | 'random' | 'mine';

interface CustomDeck {
  deck: Deck;
  /** The account the deck belongs to (null: saved signed out, in this browser). */
  ownerId: string | null;
}

interface Remembered {
  mode: PlayMode;
  source: DeckSource;
  custom: CustomDeck | null;
  playerName: string;
}

interface PlayState extends Remembered {
  lordSlug: string;
  /** The stage's fades and embers (the device's own reduced-motion setting also turns them off). */
  motion: boolean;
  selectLord: (slug: string) => void;
  setMode: (mode: PlayMode) => void;
  setSource: (source: DeckSource) => void;
  /** Plays a saved deck: its Lord takes the stage. */
  chooseDeck: (deck: Deck, ownerId: string | null) => void;
  /** Forgets the chosen deck (deleted, or its owner signed out). */
  dropDeck: () => void;
  setPlayerName: (name: string) => void;
  setMotion: (on: boolean) => void;
}

const LORD_KEY = 'lop-play-lord';
const MOTION_KEY = 'lop-play-motion';
const SESSION_KEY = 'lop-play-setup';

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null; // storage blocked: the screen just starts fresh
  }
}
function write(storage: () => Storage, key: string, value: string) {
  try {
    storage().setItem(key, value);
  } catch {
    /* not remembered, nothing else lost */
  }
}
const local = () => localStorage;
const session = () => sessionStorage;

function remembered(): Remembered {
  const fresh: Remembered = { mode: 'practice', source: 'starter', custom: null, playerName: '' };
  try {
    const saved = JSON.parse(read(session, SESSION_KEY) ?? 'null') as Partial<Remembered> | null;
    if (!saved) return fresh;
    const deck = saved.custom?.deck && withCurrentLord(saved.custom.deck);
    const custom = saved.custom && deck && lordByName(deck.nexusLordName) ? { ...saved.custom, deck } : null;
    const mode = saved.mode === 'online' ? 'online' : 'practice';
    let source: DeckSource = saved.source === 'random' || saved.source === 'mine' ? saved.source : 'starter';
    if (source === 'random' && mode === 'online') source = 'starter';
    return { mode, source, custom, playerName: typeof saved.playerName === 'string' ? saved.playerName : '' };
  } catch {
    return fresh;
  }
}

/** A Lord named in the link (?lord=xalith), else the last one played here, else Seris. */
function firstLord(start: Remembered): string {
  const linked = lordBySlug(new URLSearchParams(window.location.search).get('lord')?.toLowerCase());
  if (linked) return linked.slug;
  const deckLord = start.source === 'mine' ? lordByName(start.custom?.deck.nexusLordName) : undefined;
  return (deckLord ?? lordBySlug(read(local, LORD_KEY)) ?? FIRST_LORD).slug;
}

export const usePlayStore = create<PlayState>((set, get) => {
  const start = remembered();
  const lordSlug = firstLord(start);
  // The website's "Play as Elowen" (?lord=elowen&deck=starter) means their starter deck, not one built here.
  if (start.source !== 'starter' && new URLSearchParams(window.location.search).get('deck') === 'starter') start.source = 'starter';
  if (start.source === 'mine' && lordByName(start.custom?.deck.nexusLordName)?.slug !== lordSlug) start.source = 'starter';
  return {
    ...start,
    lordSlug,
    motion: read(local, MOTION_KEY) !== 'off',

    selectLord: (slug) => {
      if (!lordBySlug(slug)) return;
      const { source, custom } = get();
      // A saved deck belongs to its Lord: another Lord goes back to a starter.
      const leaving = source === 'mine' && lordByName(custom?.deck.nexusLordName)?.slug !== slug;
      set({ lordSlug: slug, ...(leaving ? { source: 'starter' as const } : {}) });
      write(local, LORD_KEY, slug);
    },
    setMode: (mode) => set((s) => ({ mode, source: mode === 'online' && s.source === 'random' ? 'starter' : s.source })),
    setSource: (source) => {
      if (source === 'random' && get().mode === 'online') return;
      const lord = source === 'mine' ? lordByName(get().custom?.deck.nexusLordName) : undefined;
      set({ source, ...(lord ? { lordSlug: lord.slug } : {}) });
    },
    chooseDeck: (deck, ownerId) => {
      const lord = lordByName(deck.nexusLordName);
      set({ source: 'mine', custom: { deck, ownerId }, ...(lord ? { lordSlug: lord.slug } : {}) });
      if (lord) write(local, LORD_KEY, lord.slug);
    },
    dropDeck: () => set((s) => ({ custom: null, source: s.source === 'mine' ? 'starter' : s.source })),
    setPlayerName: (playerName) => set({ playerName }),
    setMotion: (motion) => {
      set({ motion });
      write(local, MOTION_KEY, motion ? 'on' : 'off');
    },
  };
});

usePlayStore.subscribe((s, before) => {
  if (s.mode === before.mode && s.source === before.source && s.custom === before.custom && s.playerName === before.playerName) return;
  const { mode, source, custom, playerName } = s;
  write(session, SESSION_KEY, JSON.stringify({ mode, source, custom, playerName }));
});
