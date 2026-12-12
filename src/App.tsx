import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useGameStore } from './engine/store';
import { buildGoldfishStateFromDeck } from './engine/initialState';
import { startMatch } from './engine/match';
import { Board } from './components/Board';
import { DeckBuilder } from './components/DeckBuilder';
import { OnlineSetup } from './components/OnlineSetup';
import { DeckPicker } from './components/DeckPicker';
import { SetupDeckList } from './components/SetupDeckList';
import { MUSIC, useMusic } from './audio/music';
import { SFX, clickSoundFor, hoverSoundFor, preloadSfx } from './audio/sfx';
import { SiteHeader } from './components/SiteHeader';
import { ZoneCorners } from './components/ZoneCorners';
import { LordAuraFit } from './components/LordAura';
import { ascendKind } from './components/ascendPalette';
import { useLordFlip } from './components/useLordFlip';
import { TransformIcon } from './components/icons';
import type { Affinity } from './data/affinities';
import { AFFINITIES } from './data/affinities';
import { getNexusLordOptions as lordOptionsFor } from './data/cardPools';
import { useAuthStore } from './net/authStore';
import { isAdmin } from './net/adminGate';
import { useMultiplayerStore } from './net/multiplayerStore';
import { resolveRejoin, watchRoomHandshake } from './net/matchHandshake';
import { listSavedDecks } from './deck/storage';
import { listCloudDecks } from './net/cloudDecks';
import type { Deck } from './deck/types';
import { STARTER_DECKS } from './deck/starterDecks';
import { getUniversalCardIndex } from './deck/cardPool';
import { expandDeckToTemplates } from './deck/instantiate';
import { validateDeck } from './deck/validate';

// Lazy-loaded (not a static import like every other screen here) because it
// pulls in jsPDF/JSZip for the print-download feature — admin-only code
// that would otherwise add ~500KB to the bundle every regular player
// downloads on first load, just to reach the setup screen.
const CardEditor = lazy(() => import('./components/CardEditor').then((m) => ({ default: m.CardEditor })));

// An affinity isn't startable until it has at least one real Nexus Lord —
// Prismatic doesn't yet, so it's left out of the setup screen entirely
// (rather than showing an affinity you can pick but can never field a
// Lord for). Reappears automatically once real Nexus Lord art lands.
const PLAYABLE_AFFINITIES = AFFINITIES.filter((a) => lordOptionsFor(a).length > 0);

// A small four-pointed sparkle/rune glyph — one consistent icon in front of
// every setup-row label (Mode, Deck, Player name, Your deck), rather than
// guessing at a different bespoke pictogram per row.
function RowIcon() {
  return (
    <svg className="setup-row-icon" viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
      <path d="M12 1c.6 4.2 1.8 6.9 4 9 2.1 2.1 4.8 3.4 9 4-4.2.6-6.9 1.8-9 4-2.1 2.1-3.4 4.8-4 9-.6-4.2-1.8-6.9-4-9-2.1-2.1-4.8-3.4-9-4 4.2-.6 6.9-1.8 9-4 2.1-2.1 3.4-4.8 4-9Z" />
    </svg>
  );
}

interface LordPickerProps {
  label: string;
  affinity: Affinity;
  value: string;
  onChange: (name: string) => void;
}

type LordOption = ReturnType<typeof lordOptionsFor>[number];

function LordPicker({ label, affinity, value, onChange }: LordPickerProps) {
  const options = lordOptionsFor(affinity);
  return (
    <div className="setup-row setup-row-lords">
      <label><RowIcon /> {label}</label>
      <div className="lord-picker">
        {options.map((o) => (
          <LordPickerOption key={o.name} option={o} affinity={affinity} active={o.name === value} onPick={() => onChange(o.name)} />
        ))}
      </div>
    </div>
  );
}

// One Lord in the picker. Its flip button sits beside the pick button, not
// inside it (a button can't hold a button), over the art's top-right corner.
function LordPickerOption({ option: o, affinity, active, onPick }: { option: LordOption; affinity: Affinity; active: boolean; onPick: () => void }) {
  const { ref, back, flip, canFlip } = useLordFlip(o.backImageUrl);
  return (
    <div className="lord-picker-cell">
      <button type="button" className={`lord-picker-option${active ? ' active' : ''}`} data-sfx="deckSelect" onClick={onPick}>
        {o.imageUrl && (
          <div ref={ref} className="lord-picker-flip">
            {/* The same living border the Lord wears in play (LordAura). */}
            <LordAuraFit affinity={affinity} className="lord-picker-art">
              <img src={back && o.backImageUrl ? o.backImageUrl : o.imageUrl} alt={o.name} draggable={false} loading="lazy" />
            </LordAuraFit>
          </div>
        )}
        <span>{o.name}</span>
      </button>
      {canFlip && (
        <button
          type="button"
          className={`lord-flip-btn lord-picker-flip-btn${back ? ' is-back' : ''}`}
          data-sfx="cardHover"
          onClick={flip}
          title={back ? `Show ${o.name}'s front` : `Show ${o.name}'s Ascended side`}
          aria-label={back ? `Show ${o.name}'s front` : `Show ${o.name}'s Ascended side`}
        >
          <TransformIcon />
        </button>
      )}
    </div>
  );
}

// The setup screen's big Lord. Keyed by the Lord's name, so a newly picked
// Lord fades in front side up. Clicking the card or the button under it
// turns it over to its Ascended side and back.
function HeroLord({ lord, affinity }: { lord: LordOption | undefined; affinity: Affinity | undefined }) {
  const { ref, back, flip, canFlip } = useLordFlip(lord?.backImageUrl);
  const src = back && lord?.backImageUrl ? lord.backImageUrl : lord?.imageUrl;
  return (
    <>
      {lord?.imageUrl && (
        // The card itself, in a box exactly its size (see .setup-hero-card),
        // wearing the same treatment as the Lord in play: its affinity's
        // living border (LordAura) and the thin black edge of its in-game face.
        <div className="setup-hero-card">
          <div
            ref={ref}
            className={`setup-hero-flip${canFlip ? ' can-flip' : ''}`}
            onClick={flip}
            title={canFlip ? (back ? 'Click to see the front' : 'Click to see the Ascended side') : undefined}
          >
            <LordAuraFit affinity={affinity}>
              <img className="setup-hero-art" src={src} alt={back ? `${lord.name}, Ascended` : lord.name} draggable={false} />
            </LordAuraFit>
          </div>
        </div>
      )}
      <div className="setup-hero-caption">
        {canFlip && (
          <button type="button" className={`setup-hero-flip-btn${back ? ' is-back' : ''}`} data-sfx="cardHover" onClick={flip}>
            <TransformIcon />
            {back ? 'Show front' : 'Show Ascended side'}
          </button>
        )}
        <span className="setup-hero-name">
          {lord?.name}
          {back && <span className="setup-hero-side">Ascended</span>}
        </span>
        <img className="setup-hero-caption-divider" src="/ornaments/divider-diamond.png" alt="" />
      </div>
    </>
  );
}

interface SetupScreenProps {
  onOpenDeckBuilder: () => void;
  onOpenCardEditor: () => void;
}

function SetupScreen({ onOpenDeckBuilder, onOpenCardEditor }: SetupScreenProps) {
  // The setup screen's theme.
  useMusic(MUSIC.setup);
  useEffect(() => {
    preloadSfx(SFX.click);
    preloadSfx(SFX.deckSelect);
    preloadSfx(SFX.matchIntro);
    preloadSfx(SFX.hover);
  }, []);
  const startGame = useGameStore((s) => s.startGame);
  const user = useAuthStore((s) => s.user);
  const authInitialized = useAuthStore((s) => s.initialized);
  const [mode, setMode] = useState<'goldfish' | 'online'>('goldfish');
  const [goldfishSource, setGoldfishSource] = useState<'random' | 'starter' | 'mydeck'>('random');
  const [p1Name, setP1Name] = useState('Player 1');
  const [p1Affinity, setP1Affinity] = useState<Affinity>('Primal');
  const [p1LordName, setP1LordName] = useState(lordOptionsFor('Primal')[0].name);
  const [selectedDeckName, setSelectedDeckName] = useState<string | null>(null);
  const [onlineDeck, setOnlineDeck] = useState<Deck | null>(null);
  const [cloudDecks, setCloudDecks] = useState<Deck[]>([]);
  const rejoinAttempted = useRef(false);

  // Picking a new affinity invalidates whichever Nexus Lord was chosen for
  // the old one — reset to that affinity's first option rather than leaving
  // a stale name that doesn't belong to the new affinity's list.
  useEffect(() => {
    setP1LordName(lordOptionsFor(p1Affinity)[0].name);
  }, [p1Affinity]);

  // Signed-in decks may only exist in the cloud (saved from a different
  // browser/device) — fetch them whenever "My Deck" is selected while
  // signed in, same data source as the Deck Builder's Open Deck panel.
  useEffect(() => {
    if (goldfishSource !== 'mydeck' || !user) {
      setCloudDecks([]);
      return;
    }
    let cancelled = false;
    listCloudDecks(user.id)
      .then((decks) => { if (!cancelled) setCloudDecks(decks); })
      .catch(() => { if (!cancelled) setCloudDecks([]); });
    return () => { cancelled = true; };
  }, [goldfishSource, user]);

  // Decks saved in this browser under whoever's currently signed in (or
  // guest-saved decks if signed out), plus this account's cloud decks —
  // same account-scoping and local/cloud merge as the Deck Builder's Open
  // Deck panel (see deck/storage.ts and DeckBuilder's `unsyncedLocalDecks`):
  // a signed-in Save always writes both, so once synced the local and cloud
  // copies are the same deck — only list a local one separately if the
  // cloud doesn't already have that name, instead of showing duplicates.
  const localDecks = goldfishSource === 'mydeck' ? listSavedDecks(user?.id ?? null) : [];
  const unsyncedLocalDecks = user ? localDecks.filter((d) => !cloudDecks.some((c) => c.name === d.name)) : localDecks;
  const myDecks = [...unsyncedLocalDecks, ...cloudDecks].sort((a, b) => a.name.localeCompare(b.name));
  const pickableDecks: Deck[] = goldfishSource === 'starter' ? STARTER_DECKS : myDecks;
  const selectedDeck = goldfishSource === 'random' ? null : (pickableDecks.find((d) => d.name === selectedDeckName) ?? null);
  const selectedValid = selectedDeck ? validateDeck(selectedDeck).valid : false;

  const handleStartGoldfishFromDeck = () => {
    if (!selectedDeck || !selectedValid) return;
    const index = getUniversalCardIndex();
    const { lordTemplate, cards } = expandDeckToTemplates(selectedDeck, index);
    const state = startMatch(buildGoldfishStateFromDeck({ p1Name, p1LordTemplate: lordTemplate, p1Cards: cards }), { p1: selectedDeck, p2: null });
    useGameStore.getState().startGameFromState(state, false);
  };

  // Refresh-mid-match recovery: if the URL carries ?room=CODE and the
  // signed-in user already occupies a seat in that room, rejoin it
  // automatically (via the same handshake watcher used for create/join)
  // instead of dropping them back on a blank setup screen. Never seats a
  // stranger via the URL alone — resolveRejoin only succeeds for someone
  // who already occupies p1/p2 in that room.
  useEffect(() => {
    if (!authInitialized || !user || rejoinAttempted.current) return;
    const code = new URLSearchParams(window.location.search).get('room');
    if (!code) return;
    rejoinAttempted.current = true;
    resolveRejoin(code, user.id)
      .then((seat) => {
        if (!seat) return;
        useMultiplayerStore.getState().setSession({
          roomId: seat.roomId,
          code: code.toUpperCase(),
          isHost: seat.isHost,
          mySeat: seat.mySeat,
          connectionStatus: 'waiting',
        });
        setMode('online');
        watchRoomHandshake(seat.roomId, seat.mySeat, seat.isHost);
      })
      .catch(() => {
        /* stale/invalid room in the URL — fall through to the normal setup screen */
      });
  }, [authInitialized, user]);

  // Reflects whichever Nexus Lord is actually about to be played: the chosen
  // starter/saved deck's own Lord when one is selected, otherwise the
  // Random Deck affinity/lord pickers below.
  // Online mode has its own deck picker (OnlineSetup), which reports its pick here.
  const heroDeck = mode === 'online' ? onlineDeck : selectedDeck;
  const deckLord =
    heroDeck?.affinity && heroDeck?.nexusLordName
      ? lordOptionsFor(heroDeck.affinity).find((o) => o.name === heroDeck.nexusLordName)
      : null;
  const heroLord = deckLord ?? lordOptionsFor(p1Affinity).find((o) => o.name === p1LordName) ?? lordOptionsFor(p1Affinity)[0];
  const heroAffinity = (deckLord ? heroDeck?.affinity : p1Affinity) ?? undefined;

  return (
    <div className="setup-page-bg" onClickCapture={clickSoundFor}>
      <div className="setup-screen">
        <ZoneCorners className="zone-corners-flush" />
      <div className="setup-hero" data-affinity={ascendKind(heroAffinity) ?? undefined}>
        {/* A deep glow in the Lord's affinity colours behind the card. */}
        <div className="setup-hero-glow" />
        <HeroLord key={heroLord?.name} lord={heroLord} affinity={heroAffinity} />
      </div>

      <div className="setup-panel">
        <h1>Leylines of Power</h1>
        <img className="setup-divider" src="/ornaments/divider.png" alt="" />
        {mode !== 'online' && (
          <p className="setup-note">
            Goldfish is solo practice against an empty opponent side — play a randomly-generated deck, one of the
            starter decks, or one you've built yourself. Online plays a real match against a friend, over a room code.
          </p>
        )}

        <div className="setup-row">
          <label><RowIcon /> Mode</label>
          <div className="setup-toggle">
            <button className={mode === 'goldfish' ? 'active' : ''} onClick={() => setMode('goldfish')}>Goldfish</button>
            <button className={mode === 'online' ? 'active' : ''} onClick={() => setMode('online')}>Online</button>
          </div>
        </div>

        {mode === 'online' ? (
          <OnlineSetup onDeckChange={setOnlineDeck} />
        ) : (
          <>
            <div className="setup-row">
              <label><RowIcon /> Deck</label>
              <div className="setup-toggle">
                <button className={goldfishSource === 'random' ? 'active' : ''} onClick={() => setGoldfishSource('random')}>
                  Random Deck
                </button>
                <button className={goldfishSource === 'starter' ? 'active' : ''} onClick={() => setGoldfishSource('starter')}>
                  Starter Deck
                </button>
                <button className={goldfishSource === 'mydeck' ? 'active' : ''} onClick={() => setGoldfishSource('mydeck')}>
                  My Deck
                </button>
              </div>
            </div>

            <div className="setup-row">
              <label><RowIcon /> Player name</label>
              <input value={p1Name} onChange={(e) => setP1Name(e.target.value)} />
            </div>

            {goldfishSource === 'random' ? (
              <>
                <div className="setup-row">
                  <label><RowIcon /> Affinity</label>
                  <select value={p1Affinity} onChange={(e) => setP1Affinity(e.target.value as Affinity)}>
                    {PLAYABLE_AFFINITIES.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
                <LordPicker label="Nexus Lord" affinity={p1Affinity} value={p1LordName} onChange={setP1LordName} />

                <button className="btn-gold btn-ornate setup-start" data-sfx="none" onPointerOver={hoverSoundFor} onClick={() => startGame({ p1Name, p1Affinity, p1LordName })}>
                  Start Game
                </button>
              </>
            ) : (
              <>
                <div className="setup-row online-deck-row">
                  <label><RowIcon /> Your deck</label>
                  <DeckPicker
                    decks={pickableDecks}
                    selectedName={selectedDeckName}
                    onSelect={setSelectedDeckName}
                    emptyMessage="No saved decks yet — build one in the Deck Builder first."
                  />
                </div>

                <button
                  className="btn-gold btn-ornate setup-start"
                  data-sfx="none"
                  onPointerOver={hoverSoundFor}
                  disabled={!selectedDeck || !selectedValid}
                  onClick={handleStartGoldfishFromDeck}
                >
                  Start Game
                </button>
              </>
            )}
          </>
        )}

        <button className="setup-deck-builder-link" onPointerOver={hoverSoundFor} onClick={onOpenDeckBuilder}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
            <rect x="6" y="3" width="12" height="16" rx="1.5" transform="rotate(-8 12 11)" />
            <rect x="6" y="5" width="12" height="16" rx="1.5" />
          </svg>
          Deck Builder
        </button>
        {/* Hidden from everyone but the one admin account — the real access
            boundary is the card_drafts RLS policy (see adminGate.ts), this
            just keeps the entry point out of sight for regular players. */}
        {isAdmin(user) && (
          <button className="setup-deck-builder-link" onClick={onOpenCardEditor}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            Card Editor
          </button>
        )}
      </div>

      <SetupDeckList
        deck={heroDeck}
        emptyText={
          mode === 'goldfish' && goldfishSource === 'random'
            ? 'A random deck is dealt when the game starts. Choose Starter Deck or My Deck to see a decklist here.'
            : 'Choose a deck to see its list here.'
        }
      />
      </div>
    </div>
  );
}

type Screen = 'setup' | 'deckBuilder' | 'cardEditor';

function App() {
  const state = useGameStore((s) => s.state);
  const [screen, setScreen] = useState<Screen>('setup');

  // The live board gets no header — it's a tightly fit, already-tuned
  // full-viewport surface, and mid-match screen space matters more than nav
  // consistency there. The header only shows on the setup/landing screen
  // and the Deck Builder, where there's room to spare.
  if (state) return <Board />;

  const content =
    screen === 'deckBuilder' ? (
      <DeckBuilder />
    ) : screen === 'cardEditor' ? (
      <Suspense fallback={<div className="card-editor-empty">Loading…</div>}>
        <CardEditor />
      </Suspense>
    ) : (
      <SetupScreen onOpenDeckBuilder={() => setScreen('deckBuilder')} onOpenCardEditor={() => setScreen('cardEditor')} />
    );

  return (
    <div className="app-shell">
      <SiteHeader onPlayClick={() => setScreen('setup')} />
      <div className="app-content">{content}</div>
    </div>
  );
}

export default App;
