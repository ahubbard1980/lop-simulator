import { useEffect, useMemo, useRef, useState } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import { allEntries, emptyDeck, sideboardOf } from '../deck/types';
import type { Deck, DeckEntry, DeckPart } from '../deck/types';
import { validateDeck, MAX_COPIES, SIDEBOARD_MAX } from '../deck/validate';
import {
  cardKey,
  deckSpellAffinities,
  getAllowedLordAffinities,
  getAllowedSpellAffinities,
  getSplashAffinity,
  getUniversalCardIndex,
  isBasicLeyline,
  printedKey,
} from '../deck/cardPool';
import { listSavedDecks, saveDeck, deleteDeck, parseDeckText, downloadDeck } from '../deck/storage';
import { listCloudDecks, saveCloudDeck, deleteCloudDeck } from '../net/cloudDecks';
import { useAuthStore } from '../net/authStore';
import { DeckCardBrowser, type BrowseTab } from './DeckCardBrowser';
import { DeckList } from './DeckList';
import { DECK_BUILDER_MUSIC_GAIN, MUSIC, useMusic } from '../audio/music';
import { GAME_VOLUME } from '../audio/volume';
import { useCardHoverSound } from '../audio/useCardHoverSound';
import { SFX, playSfx, preloadSfx } from '../audio/sfx';
import { ASCEND_AMBIENCE, ascendAmbienceFor } from '../audio/voices';

const OTHER_PART: Record<DeckPart, DeckPart> = { main: 'side', side: 'main' };

function listOf(deck: Deck, part: DeckPart): DeckEntry[] {
  return part === 'main' ? deck.entries : sideboardOf(deck);
}

function withList(deck: Deck, part: DeckPart, list: DeckEntry[]): Deck {
  return part === 'main' ? { ...deck, entries: list } : { ...deck, sideboard: list };
}

/** One more (or one fewer) of `key` in a list. */
function bump(list: DeckEntry[], key: string, delta: 1 | -1): DeckEntry[] {
  if (delta > 0) {
    return list.some((e) => e.key === key) ? list.map((e) => (e.key === key ? { ...e, count: e.count + 1 } : e)) : [...list, { key, count: 1 }];
  }
  return list.flatMap((e) => (e.key === key ? (e.count > 1 ? [{ ...e, count: e.count - 1 }] : []) : [e]));
}

const countOf = (list: DeckEntry[]) => list.reduce((n, e) => n + e.count, 0);

export function DeckBuilder() {
  const [deck, setDeck] = useState<Deck>(emptyDeck());
  const [category, setCategory] = useState<BrowseTab>('nexusLords');
  const [search, setSearch] = useState('');
  const [openMenuOpen, setOpenMenuOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [cloudDecks, setCloudDecks] = useState<Deck[]>([]);
  const [cloudDecksLoading, setCloudDecksLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const user = useAuthStore((s) => s.user);

  // The Deck Builder's own theme, and the board's card flick as the mouse
  // moves onto a card in the browser grid or the art picker.
  useMusic(MUSIC.deckBuilder, GAME_VOLUME * DECK_BUILDER_MUSIC_GAIN);
  useCardHoverSound('.deck-browser-card-wrap');
  useEffect(() => {
    Object.values(ASCEND_AMBIENCE).forEach(preloadSfx);
    preloadSfx(SFX.deckAdd);
  }, []);

  // Every printed card, keyed by affinity+name — computed once, not
  // affinity-dependent, since deck entries can span the primary affinity
  // plus a splash (see getSplashAffinity).
  const index = useMemo(() => getUniversalCardIndex(), []);
  const splashAffinity = useMemo(() => getSplashAffinity(deck, index), [deck, index]);
  // Cards can go in before a Lord is picked, and a Lord can be picked (or
  // changed) at any point — as long as it matches an affinity in the deck.
  const spellAffinities = useMemo(() => deckSpellAffinities(deck, index), [deck, index]);
  const allowedSpells = useMemo(() => getAllowedSpellAffinities(deck, index), [deck, index]);
  const allowedLords = useMemo(() => getAllowedLordAffinities(deck, index), [deck, index]);

  // Copies in the deck and sideboard together — the copy limit covers both.
  const copyCounts = useMemo(() => {
    const m = new Map<string, number>();
    allEntries(deck).forEach((e) => m.set(e.key, (m.get(e.key) ?? 0) + e.count));
    return m;
  }, [deck]);
  const validation = useMemo(() => validateDeck(deck), [deck]);

  const flash = (text: string) => {
    setMessage(text);
    window.setTimeout(() => setMessage((m) => (m === text ? null : m)), 2500);
  };

  /** Adds one copy to the main deck or the sideboard. */
  const addCard = (tmpl: CardTemplate, part: DeckPart = 'main') => {
    const key = cardKey(tmpl);
    if (part === 'side' && countOf(sideboardOf(deck)) >= SIDEBOARD_MAX) {
      flash(`The sideboard is full (${SIDEBOARD_MAX} cards).`);
      return;
    }
    // The copy cap covers every art of the card, deck and sideboard together.
    const atCap = (d: Deck) => {
      if (isBasicLeyline(tmpl)) return false;
      const printed = printedKey(tmpl);
      const owned = allEntries(d).reduce((n, e) => {
        const card = index.get(e.key);
        return card && printedKey(card) === printed ? n + e.count : n;
      }, 0);
      return owned >= MAX_COPIES;
    };
    // The add sound, only for a copy that will actually go in — checked
    // against the deck as rendered, since a sound can't go inside setDeck's
    // updater (which may run twice).
    if (!atCap(deck)) playSfx(SFX.deckAdd);
    setDeck((d) => {
      if (atCap(d)) return d;
      if (part === 'side' && countOf(sideboardOf(d)) >= SIDEBOARD_MAX) return d;
      return withList(d, part, bump(listOf(d, part), key, 1));
    });
  };

  /** Takes one copy out of `part` — or, given none, out of the main deck if it's there, else the sideboard. */
  const removeCard = (key: string, part?: DeckPart) => {
    // The add sound again, for a copy that's actually there to take out.
    const fromNow = part ?? (listOf(deck, 'main').some((e) => e.key === key) ? 'main' : 'side');
    if (listOf(deck, fromNow).some((e) => e.key === key && e.count > 0)) playSfx(SFX.deckAdd);
    setDeck((d) => {
      const from = part ?? (listOf(d, 'main').some((e) => e.key === key) ? 'main' : 'side');
      return withList(d, from, bump(listOf(d, from), key, -1));
    });
  };

  /** Moves one copy between the main deck and the sideboard. */
  const moveCard = (key: string, from: DeckPart) => {
    const to = OTHER_PART[from];
    if (to === 'side' && countOf(sideboardOf(deck)) >= SIDEBOARD_MAX) {
      flash(`The sideboard is full (${SIDEBOARD_MAX} cards).`);
      return;
    }
    setDeck((d) => {
      if (!listOf(d, from).some((e) => e.key === key)) return d;
      if (to === 'side' && countOf(sideboardOf(d)) >= SIDEBOARD_MAX) return d;
      const taken = withList(d, from, bump(listOf(d, from), key, -1));
      return withList(taken, to, bump(listOf(taken, to), key, 1));
    });
  };

  const addCardByKey = (key: string, part: DeckPart) => {
    const tmpl = index.get(key);
    if (tmpl) addCard(tmpl, part);
  };

  const setNexusLord = (tmpl: CardTemplate) => {
    const newAffinity = tmpl.affinity;
    // The Lord has to match the deck (the browser only offers ones that do).
    if (!allowedLords.includes(newAffinity)) {
      flash(`A ${newAffinity} Nexus Lord doesn't match this deck's affinities (${allowedLords.join(', ')}).`);
      return;
    }
    // Choosing a Lord sounds its affinity's Ascend (the forest for Primal,
    // the surge for Chaos — see ASCEND_AMBIENCE); affinities without one
    // yet stay quiet, and pick theirs up when it's added there.
    const ascend = ascendAmbienceFor(newAffinity);
    if (ascend) playSfx(ascend);
    // The deck's cards stay: the Lord's affinity is one they already use,
    // and the other one (if any) becomes the splash.
    setDeck((d) => ({ ...d, nexusLordName: tmpl.name, affinity: newAffinity }));
    setCategory('creatures');
  };

  // Taking the Lord out takes its affinity with it: the deck's cards then
  // decide which Lords fit (getAllowedLordAffinities).
  const clearLord = () => setDeck((d) => ({ ...d, nexusLordName: null, affinity: null }));
  const renameDeck = (name: string) => setDeck((d) => ({ ...d, name }));

  const startOver = () => {
    if (allEntries(deck).length > 0 || deck.nexusLordName) {
      if (!window.confirm('Start a new deck? Unsaved changes will be lost.')) return;
    }
    setDeck(emptyDeck());
    setCategory('nexusLords');
  };

  const ownerId = user?.id ?? null;

  const handleSave = () => {
    saveDeck(deck, ownerId);
    if (user) {
      saveCloudDeck(user.id, deck)
        .then(() => flash(`Saved "${deck.name}" (synced to your account).`))
        .catch((err: unknown) => flash(err instanceof Error ? err.message : 'Saved locally, but the cloud save failed.'));
    } else {
      flash(`Saved "${deck.name}".`);
    }
  };

  const handleOpen = (loaded: Deck) => {
    setDeck(loaded);
    setCategory(loaded.affinity ? 'creatures' : 'nexusLords');
    setOpenMenuOpen(false);
  };

  // Deleting a cloud deck also clears any same-named local copy — Save
  // always writes both, so leaving the local copy behind would just make
  // the just-deleted deck immediately reappear under "Not Synced Yet".
  const handleDeleteCloud = (name: string) => {
    if (!user) return;
    if (!window.confirm(`Delete "${name}" from your account? This can't be undone.`)) return;
    deleteCloudDeck(user.id, name)
      .then(() => {
        deleteDeck(name, ownerId);
        setCloudDecks((prev) => prev.filter((d) => d.name !== name));
        flash(`Deleted "${name}".`);
      })
      .catch((err: unknown) => flash(err instanceof Error ? err.message : 'Could not delete that deck.'));
  };

  const handleDeleteLocal = (name: string) => {
    if (!window.confirm(`Delete "${name}"? This can't be undone.`)) return;
    deleteDeck(name, ownerId);
    flash(`Deleted "${name}".`);
  };

  const handleUploadFile = async (file: File) => {
    try {
      const text = await file.text();
      const loaded = parseDeckText(text);
      setDeck(loaded);
      setCategory(loaded.affinity ? 'creatures' : 'nexusLords');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not read that file.');
    }
  };

  const localDecks = openMenuOpen ? listSavedDecks(ownerId) : [];
  // Once signed in, Save writes every deck to both places, so the common
  // case is "local decks" and "cloud decks" being the same list — showing
  // both would just be duplicates. Only surface local decks that predate
  // this account (or this device hasn't synced yet) as a distinct section,
  // so a regular signed-in user just sees one list: their decks.
  const unsyncedLocalDecks = user ? localDecks.filter((d) => !cloudDecks.some((c) => c.name === d.name)) : localDecks;

  // Reactive to `user` (not just fired once at click-time) — Supabase's
  // session restore on page load is async, so `user` can still be null at
  // the instant this panel is opened even though the admin/player really is
  // signed in; without this dependency, the one-shot version left
  // cloudDecks stuck at [] forever once that race was lost, since nothing
  // ever retried when `user` populated moments later. Mirrors the same
  // pattern App.tsx's SetupScreen and OnlineSetup.tsx already use.
  useEffect(() => {
    if (!openMenuOpen || !user) {
      if (!user) setCloudDecks([]);
      return;
    }
    let cancelled = false;
    setCloudDecksLoading(true);
    listCloudDecks(user.id)
      .then((decks) => {
        if (!cancelled) setCloudDecks(decks);
      })
      .catch((err: unknown) => {
        if (!cancelled) flash(err instanceof Error ? err.message : 'Could not load cloud decks.');
      })
      .finally(() => {
        if (!cancelled) setCloudDecksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [openMenuOpen, user]);

  const toggleOpenMenu = () => setOpenMenuOpen((v) => !v);

  return (
    <div className="deck-builder">
      <div className="deck-topbar">
        <input className="deck-search" placeholder="Search cards…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="deck-menubar">
        <div className="deck-menubar-left">{message && <span className="deck-flash">{message}</span>}</div>
        <div className="deck-menubar-actions">
          <div className="deck-open-wrap">
            <button onClick={toggleOpenMenu}>Open Deck</button>
            {openMenuOpen && (
              <div className="deck-open-panel">
                {user ? (
                  <>
                    {cloudDecksLoading ? (
                      <div className="deck-open-empty">Loading…</div>
                    ) : cloudDecks.length === 0 ? (
                      <div className="deck-open-empty">No saved decks yet.</div>
                    ) : (
                      cloudDecks.map((d) => (
                        <div className="deck-open-item" key={`cloud-${d.name}`}>
                          <button className="deck-open-item-name" onClick={() => handleOpen(d)}>
                            {d.name} <span className="deck-open-item-affinity">{d.affinity ?? '—'}</span>
                          </button>
                          <button className="deck-open-item-delete" title={`Delete "${d.name}"`} onClick={() => handleDeleteCloud(d.name)}>
                            ×
                          </button>
                        </div>
                      ))
                    )}
                    {unsyncedLocalDecks.length > 0 && (
                      <>
                        <div className="deck-open-section-label">Not Synced Yet (this device only)</div>
                        {unsyncedLocalDecks.map((d) => (
                          <div className="deck-open-item" key={`local-${d.name}`}>
                            <button className="deck-open-item-name" onClick={() => handleOpen(d)}>
                              {d.name} <span className="deck-open-item-affinity">{d.affinity ?? '—'}</span>
                            </button>
                            <button className="deck-open-item-delete" title={`Delete "${d.name}"`} onClick={() => handleDeleteLocal(d.name)}>
                              ×
                            </button>
                          </div>
                        ))}
                      </>
                    )}
                  </>
                ) : unsyncedLocalDecks.length === 0 ? (
                  <div className="deck-open-empty">No saved decks yet.</div>
                ) : (
                  unsyncedLocalDecks.map((d) => (
                    <div className="deck-open-item" key={`local-${d.name}`}>
                      <button className="deck-open-item-name" onClick={() => handleOpen(d)}>
                        {d.name} <span className="deck-open-item-affinity">{d.affinity ?? '—'}</span>
                      </button>
                      <button className="deck-open-item-delete" title={`Delete "${d.name}"`} onClick={() => handleDeleteLocal(d.name)}>
                        ×
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
          <button onClick={() => fileInputRef.current?.click()}>Upload</button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,text/plain"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUploadFile(file);
              e.target.value = '';
            }}
          />
          <button onClick={() => downloadDeck(deck)}>Download</button>
          <button onClick={handleSave}>Save</button>
          <button onClick={startOver}>Start Over</button>
        </div>
      </div>

      <div className="deck-main">
        <DeckCardBrowser
          affinity={deck.affinity}
          splashAffinity={splashAffinity}
          spellAffinities={spellAffinities}
          allowedSpells={allowedSpells}
          allowedLords={allowedLords}
          category={category}
          onCategoryChange={setCategory}
          search={search}
          copyCounts={copyCounts}
          onAddCard={addCard}
          onRemoveCard={removeCard}
          onSetNexusLord={setNexusLord}
        />
        <DeckList
          deck={deck}
          validation={validation}
          index={index}
          onRenameDeck={renameDeck}
          onAdd={addCardByKey}
          onRemove={removeCard}
          onMove={moveCard}
          onClearLord={clearLord}
        />
      </div>
    </div>
  );
}
