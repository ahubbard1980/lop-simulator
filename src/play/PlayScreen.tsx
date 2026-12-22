import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type TouchEvent } from 'react';
import { MUSIC, useMusic } from '../audio/music';
import { useCardHoverSound } from '../audio/useCardHoverSound';
import { SFX, clickSoundFor, hoverSoundFor, preloadSfx } from '../audio/sfx';
import { getUniversalCardIndex } from '../deck/cardPool';
import { expandDeckToTemplates } from '../deck/instantiate';
import type { Deck } from '../deck/types';
import { validateDeck } from '../deck/validate';
import { buildGoldfishStateFromDeck } from '../engine/initialState';
import { startMatch } from '../engine/match';
import { useGameStore } from '../engine/store';
import { isAdmin } from '../net/adminGate';
import { useAuthStore } from '../net/authStore';
import { resolveRejoin, watchRoomHandshake } from '../net/matchHandshake';
import { REJOIN_KEY, useMultiplayerStore } from '../net/multiplayerStore';
import { isSupabaseConfigured } from '../net/supabaseClient';
import { tutorialFinishedBefore, useTutorialStore } from '../tutorial/tutorialStore';
import { AccountDialog } from './AccountDialog';
import { DecklistDialog } from './DecklistDialog';
import { Dialog } from './Dialog';
import { LordInspector } from './LordInspector';
import { LordStage } from './LordStage';
import { FIRST_LORD, LORDS, ROSTER, lordBySlug, portraitStyle, starterFor, starterTitle, type Lord } from './lords';
import { MatchSetup } from './MatchSetup';
import { MyDecksDialog } from './MyDecksDialog';
import { usePlayStore } from './playStore';
import { SettingsDialog } from './SettingsDialog';
import { SoundMenu } from './SoundMenu';
import { Icon, Sigil, Symbols } from './Symbols';
import { PHONE, useMedia, useMotion } from './useMedia';
import { freeDeckName, useMyDecks } from './useMyDecks';
import { useOnlineRoom } from './useOnlineRoom';

interface PlayScreenProps {
  /** Opens the Deck Builder: on a deck to edit, or on a new one. */
  onOpenDeckBuilder: (deck: Deck | null) => void;
  onOpenCardEditor: () => void;
}

/** The window open over the screen, if any. 'online' is the account one, opened to play online. */
type OpenWindow = 'card' | 'list' | 'decks' | 'settings' | 'account' | 'online' | 'sheet';

const startTutorial = () => useTutorialStore.getState().start();

/** Game setup: pick a Nexus Lord, a deck and how to play. */
export function PlayScreen({ onOpenDeckBuilder, onOpenCardEditor }: PlayScreenProps) {
  // The setup screen's theme, and a card flick as the mouse moves onto a Lord.
  useMusic(MUSIC.setup);
  useCardHoverSound('.pl-lord');
  useEffect(() => {
    preloadSfx(SFX.click);
    preloadSfx(SFX.deckSelect);
    preloadSfx(SFX.matchIntro);
    preloadSfx(SFX.hover);
    preloadSfx(SFX.cardHover);
  }, []);

  const { lordSlug, mode, source, custom, playerName, selectLord, setSource, setMode, chooseDeck, dropDeck } = usePlayStore();
  const user = useAuthStore((s) => s.user);
  const authInitialized = useAuthStore((s) => s.initialized);
  const moving = useMotion();
  const phone = useMedia(PHONE);
  const [open, setOpen] = useState<OpenWindow | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const close = () => setOpen(null);

  const lord = lordBySlug(lordSlug) ?? FIRST_LORD;
  const ownerId = user?.id ?? null;
  const shelf = useMyDecks();

  // A saved deck belongs to the account it was chosen under. Once it's clear
  // who is signed in, one that belongs to someone else is let go.
  useEffect(() => {
    if (authInitialized && custom && custom.ownerId !== ownerId) dropDeck();
  }, [authInitialized, custom, ownerId, dropDeck]);

  // ---- The deck about to be played (none for Random: it's dealt at the start) ----
  const deck = source === 'mine' ? (custom?.deck ?? null) : source === 'starter' ? starterFor(lord) : null;
  const deckTitle = source === 'mine' ? (custom?.deck.name ?? 'My Deck') : starterTitle(lord);
  const deckProblem = useMemo(() => {
    if (source === 'starter' && !deck) return `${lord.name} has no starter deck yet. Try Random or a deck of your own.`;
    const check = deck && validateDeck(deck);
    return check && !check.valid ? check.errors[0] : null;
  }, [deck, source, lord]);

  const defaultName = mode === 'online' ? (user?.email?.split('@')[0] ?? 'Player') : 'Player 1';
  const name = playerName.trim() || defaultName;
  const room = useOnlineRoom(deck, name);

  // Refresh-mid-match recovery: if the URL carries ?room=CODE and the
  // signed-in user already occupies a seat in that room, rejoin it
  // automatically (via the same handshake watcher used for create/join)
  // instead of dropping them back on a blank setup screen. Never seats a
  // stranger via the URL alone — resolveRejoin only succeeds for someone
  // who already occupies p1/p2 in that room.
  const rejoinAttempted = useRef(false);
  useEffect(() => {
    if (!authInitialized || !user || rejoinAttempted.current) return;
    const code = new URLSearchParams(window.location.search).get('room') ?? sessionStorage.getItem(REJOIN_KEY);
    if (!code) return;
    rejoinAttempted.current = true;
    let timer = 0;
    let tries = 0;
    const rejoin = () => resolveRejoin(code, user.id)
      .then((seat) => {
        sessionStorage.removeItem(REJOIN_KEY);
        // Not a room of theirs (a stale or invalid link): the setup screen as usual.
        if (!seat) return;
        // Online first: useOnlineRoom cancels a room that's waiting while in Practice.
        setMode('online');
        useMultiplayerStore.getState().setSession({
          roomId: seat.roomId,
          code: code.toUpperCase(),
          isHost: seat.isHost,
          mySeat: seat.mySeat,
          connectionStatus: 'waiting',
        });
        watchRoomHandshake(seat.roomId, seat.mySeat, seat.isHost);
      })
      .catch(() => {
        // Couldn't ask just now: a match isn't given up for that.
        if (tries++ < 8) timer = window.setTimeout(rejoin, Math.min(1000 * 2 ** (tries - 1), 8000));
      });
    void rejoin();
    return () => window.clearTimeout(timer);
    // The account, not each renewal of its sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authInitialized, user?.id, setMode]);

  // ---- Starting ----
  const startPractice = () => {
    if (source === 'random') {
      useGameStore.getState().startGame({ p1Name: name, p1Affinity: lord.affinity, p1LordName: lord.fullName });
      return;
    }
    if (!deck || deckProblem) return;
    const { lordTemplate, cards } = expandDeckToTemplates(deck, getUniversalCardIndex());
    const state = startMatch(buildGoldfishStateFromDeck({ p1Name: name, p1LordTemplate: lordTemplate, p1Cards: cards }), { p1: deck, p2: null });
    useGameStore.getState().startGameFromState(state, false);
  };

  const go = (() => {
    if (mode === 'online' && !room.signedIn)
      return { label: 'Sign In to Play', disabled: !isSupabaseConfigured || !authInitialized, run: () => setOpen('online') };
    if (source === 'mine' && !deck) return { label: 'Choose Deck', disabled: false, run: () => setOpen('decks') };
    if (mode === 'online') {
      const creating = room.action === 'create';
      const label = room.working ? (creating ? 'Creating…' : 'Joining…') : creating ? 'Create Room' : 'Join Room';
      return { label, disabled: !room.ready, run: room.go };
    }
    return { label: 'Start Game', disabled: !!deckProblem, run: startPractice };
  })();

  // ---- Choosing a Lord ----
  const locked = room.waiting; // the deck is already in the room
  const pick = (next: Lord) => {
    if (!locked) selectLord(next.slug);
  };
  const step = (n: number): Lord => {
    const next = LORDS[(LORDS.indexOf(lord) + n + LORDS.length) % LORDS.length];
    pick(next);
    return next;
  };

  const onRosterKey = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
    if (!by || !(e.target instanceof Element) || !e.target.closest('.pl-lord')) return;
    e.preventDefault();
    const next = step(by);
    // On a phone the next Lord can be in a row that isn't drawn until it's picked.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.pl-lord[data-id="${next.slug}"]`)?.focus({ preventScroll: true }));
  };

  // Swiping across the painting on a phone steps through the Lords.
  const drag = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const onControl = e.target instanceof Element && e.target.closest('button, input, form');
    drag.current = onControl ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const from = drag.current;
    drag.current = null;
    if (!from) return;
    const dx = e.changedTouches[0].clientX - from.x;
    const dy = e.changedTouches[0].clientY - from.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 1.6 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
  };

  // The name settles in when the Lord changes (not on arrival).
  const nameRef = useRef<HTMLHeadingElement>(null);
  const shown = useRef(lord.slug);
  useEffect(() => {
    if (shown.current === lord.slug) return;
    shown.current = lord.slug;
    if (!moving) return;
    nameRef.current?.animate(
      [
        { opacity: 0.1, transform: 'translateY(7px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 390, easing: 'ease-out' },
    );
  }, [lord, moving]);

  // ---- The Deck Builder ----
  const openBuilder = () => onOpenDeckBuilder(source === 'mine' ? deck : null);
  const editDeck = () => {
    if (!deck) return;
    onOpenDeckBuilder(source === 'mine' ? deck : { ...structuredClone(deck), name: freeDeckName(starterTitle(lord), shelf.decks) });
  };

  const setup = (onClose?: () => void) => (
    <MatchSetup
      room={room}
      go={go}
      defaultName={defaultName}
      customName={custom?.deck.name ?? null}
      deckProblem={deckProblem}
      onPickDeck={() => setOpen('decks')}
      onTutorial={tutorialFinishedBefore() ? null : startTutorial}
      onClose={onClose}
    />
  );
  // Online, the phone's button opens the sheet: that's where the room is set up.
  const inRoom = mode === 'online' && room.signedIn;

  return (
    <div className={`pl${moving ? '' : ' pl-calm'}`} style={{ '--pl-accent': lord.tint } as CSSProperties} onClickCapture={clickSoundFor}>
      <Symbols />
      <div id="pl-game" className="pl-game" onClick={() => menuOpen && setMenuOpen(false)}>
        <header className="pl-mast">
          <a href="https://leylinesofpower.com/" className="pl-brand" aria-label="Leylines of Power home">
            <img src="/play/crest.svg" alt="" />
            <span>
              Leylines<span>of Power</span>
            </span>
          </a>
          <nav id="pl-nav" aria-label="Game" className={menuOpen ? 'pl-show' : undefined}>
            <button type="button" className="pl-active" aria-current="page">
              <Icon name="blade" />
              Play
            </button>
            <button type="button" onPointerOver={hoverSoundFor} onClick={openBuilder}>
              <Icon name="stack" />
              Deck Builder
            </button>
            <button type="button" onPointerOver={hoverSoundFor} onClick={startTutorial}>
              <Icon name="solo" />
              Tutorial
            </button>
            <a href="https://leylinesofpower.com/rules">
              <Icon name="book" />
              Rules
            </a>
            {/* Hidden from everyone but the one admin account — the real access
                boundary is the card_drafts RLS policy (see adminGate.ts), this
                just keeps the entry point out of sight for regular players. */}
            {isAdmin(user) && (
              <button type="button" onClick={onOpenCardEditor}>
                <Icon name="write" />
                Card Editor
              </button>
            )}
          </nav>
          <div className="pl-tools" onPointerOver={hoverSoundFor}>
            <SoundMenu />
            <button type="button" aria-label="Game settings" title="Game settings" onClick={() => setOpen('settings')}>
              <Icon name="gear" />
            </button>
            {isSupabaseConfigured && authInitialized && (
              <button type="button" className="pl-login" title={user?.email} onClick={() => setOpen('account')}>
                <Icon name="person" />
                <span>{user ? (user.email?.split('@')[0] ?? 'Account') : 'Sign In'}</span>
              </button>
            )}
            <button
              type="button"
              id="pl-menubtn"
              aria-controls="pl-nav"
              aria-expanded={menuOpen}
              aria-label="Menu"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((v) => !v);
              }}
            >
              <Icon name="menu" />
            </button>
          </div>
        </header>

        <main>
          <section className="pl-theatre" aria-label="Selected Lord and match options" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            <LordStage lord={lord} moving={moving} />
            <div className="pl-intro" aria-live="polite" aria-atomic="true">
              <div id="pl-affLabel" className="pl-smalltitle">
                <Sigil affinity={lord.affinity} />
                {lord.affinity}
              </div>
              <h1 ref={nameRef} style={{ '--pl-name-size': `${lord.look.nameSize}vw` } as CSSProperties}>
                {lord.name}
              </h1>
              <p id="pl-epithet">{lord.epithet}</p>
              <Icon name="ornament" className="pl-orn" />
              <p id="pl-summary">{lord.look.summary}</p>
              <div className="pl-intro-actions" onPointerOver={hoverSoundFor}>
                <button type="button" className="pl-outline" onClick={() => setOpen('card')}>
                  <Icon name="card" />
                  View Card
                </button>
                {source === 'random' ? (
                  <button
                    type="button"
                    className="pl-outline"
                    data-sfx="deckSelect"
                    aria-label="Pick a random Nexus Lord"
                    onClick={() => step(1 + Math.floor(Math.random() * (LORDS.length - 1)))}
                  >
                    <Icon name="dice" />
                    Shuffle Lord
                  </button>
                ) : (
                  <button type="button" className="pl-outline" onClick={() => setOpen(deck ? 'list' : 'decks')}>
                    <Icon name="list" />
                    Decklist
                  </button>
                )}
              </div>
            </div>
            <div className="pl-hero-controls" onPointerOver={hoverSoundFor}>
              <button type="button" aria-label="Previous Nexus Lord" data-sfx="deckSelect" disabled={locked} onClick={() => step(-1)}>
                <Icon name="left" />
              </button>
              <button type="button" aria-label="Next Nexus Lord" data-sfx="deckSelect" disabled={locked} onClick={() => step(1)}>
                <Icon name="left" />
              </button>
            </div>
            {!phone && setup()}
          </section>

          <section className="pl-lineup" aria-labelledby="pl-choose">
            <h2 id="pl-choose">
              <span>Choose Your Nexus Lord</span>
            </h2>
            <div id="pl-affTabs" role="group" aria-label="Choose affinity">
              {ROSTER.map(({ affinity, tint }) => {
                const first = LORDS.find((l) => l.affinity === affinity);
                return (
                  <button
                    key={affinity}
                    type="button"
                    data-sfx="deckSelect"
                    disabled={locked}
                    aria-pressed={affinity === lord.affinity}
                    style={{ '--pl-tone': tint } as CSSProperties}
                    onClick={() => first && pick(first)}
                  >
                    <Sigil affinity={affinity} />
                    <span>{affinity}</span>
                  </button>
                );
              })}
            </div>
            <div id="pl-groups" onKeyDown={onRosterKey}>
              {ROSTER.map(({ affinity, tint }) => (
                <div key={affinity} className={`pl-affgroup${affinity === lord.affinity ? ' pl-chosen' : ''}`} style={{ '--pl-tone': tint } as CSSProperties}>
                  <h3 className="pl-affName">
                    <Sigil affinity={affinity} />
                    {affinity}
                  </h3>
                  <div className="pl-triplet" role="group" aria-label={affinity}>
                    {LORDS.filter((l) => l.affinity === affinity).map((l) => (
                      <button
                        key={l.slug}
                        type="button"
                        className="pl-lord"
                        data-id={l.slug}
                        data-sfx="deckSelect"
                        disabled={locked}
                        aria-label={l.fullName}
                        aria-pressed={l === lord}
                        onClick={() => pick(l)}
                      >
                        <span className="pl-gem">
                          <span className="pl-portrait" style={portraitStyle(l)} />
                        </span>
                        <span>{l.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {phone && (
            <div className="pl-phoneBar">
              <button type="button" aria-label="Edit match setup" onClick={() => setOpen('sheet')}>
                <span id="pl-phoneMode">{mode === 'online' ? 'Online' : 'Practice'}</span>
                <b id="pl-phoneType">
                  {room.waiting
                    ? `Waiting · ${room.roomCode ?? ''}`
                    : source === 'random'
                      ? 'Random deck'
                      : source === 'mine'
                        ? (custom?.deck.name ?? 'My Decks')
                        : 'Starter deck'}
                </b>
                <Icon name="gear" />
              </button>
              <button
                type="button"
                className="pl-primary"
                id="pl-phoneStart"
                data-sfx="none"
                disabled={!inRoom && go.disabled}
                onClick={() => (inRoom ? setOpen('sheet') : go.run())}
              >
                <Icon name="blade" />
                <span>{inRoom ? (room.waiting ? 'View Room' : 'Set Up Room') : mode === 'online' ? 'Sign In' : go.label}</span>
              </button>
            </div>
          )}
        </main>
      </div>

      {open === 'sheet' && phone && (
        <Dialog id="pl-mobileSheet" labelledBy="pl-formtitle" onClose={close} closeButton={false}>
          {setup(close)}
        </Dialog>
      )}
      {open === 'card' && <LordInspector lord={lord} onClose={close} />}
      {open === 'list' && deck && (
        <DecklistDialog deck={deck} title={deckTitle} editLabel={source === 'mine' ? 'Edit Deck' : 'Edit a Copy'} onEdit={editDeck} onClose={close} />
      )}
      {open === 'decks' && (
        <MyDecksDialog
          shelf={shelf}
          onChoose={(d) => {
            chooseDeck(d, ownerId);
            close();
          }}
          onEdit={onOpenDeckBuilder}
          onCreate={() => onOpenDeckBuilder(null)}
          onStarter={() => {
            setSource('starter');
            close();
          }}
          onClose={close}
        />
      )}
      {open === 'settings' && <SettingsDialog onClose={close} />}
      {(open === 'account' || open === 'online') && <AccountDialog forOnline={open === 'online'} onClose={close} />}
    </div>
  );
}
