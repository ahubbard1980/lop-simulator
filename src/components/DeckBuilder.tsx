import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import { allEntries, emptyDeck, sideboardOf } from '../deck/types';
import type { Deck, DeckEntry, DeckPart } from '../deck/types';
import { DECK_TARGET, MAX_COPIES, SIDEBOARD_MAX, validateDeck } from '../deck/validate';
import {
  cardKey,
  deckSpellAffinities,
  getAllowedLordAffinities,
  getAllowedSpellAffinities,
  getSplashAffinity,
  getUniversalCardIndex,
  groupPrintings,
  isBasicLeyline,
  printedKey,
} from '../deck/cardPool';
import { downloadDeck, parseDeckText, saveDeck } from '../deck/storage';
import { saveCloudDeck } from '../net/cloudDecks';
import { DECK_BUILDER_TRACKS, useMusicPlaylist } from '../audio/music';
import { useCardHoverSound } from '../audio/useCardHoverSound';
import { useSoundSettings } from '../audio/settings';
import { SFX, clickSoundFor, hoverSoundFor, playSfx, preloadSfx } from '../audio/sfx';
import { ASCEND_AMBIENCE, ascendAmbienceFor } from '../audio/voices';
import { LordInspector } from '../play/LordInspector';
import { lordByName } from '../play/lords';
import { usePlayStore } from '../play/playStore';
import { SettingsDialog } from '../play/SettingsDialog';
import { Icon, Symbols, type IconName } from '../play/Symbols';
import { useMotion } from '../play/useMedia';
import { useMyDecks } from '../play/useMyDecks';
import { ArtPicker, CardDetail } from './DeckCardDialogs';
import { DeckCardBrowser, NO_FILTERS, type BrowseTab, type CardFilters } from './DeckCardBrowser';
import { DeckLayer } from './DeckLayer';
import { DeckList } from './DeckList';
import { DeckShelf } from './DeckShelf';

const OTHER_PART: Record<DeckPart, DeckPart> = { main: 'side', side: 'main' };
const UNDO_LIMIT = 150;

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

/** The deck being built, with the steps back and forward. Its name isn't part of them. */
interface Work {
  deck: Deck;
  past: Deck[];
  future: Deck[];
}

/** The window open over the builder, if any. */
type Layer =
  | { kind: 'shelf' }
  | { kind: 'options' }
  | { kind: 'settings' }
  | { kind: 'card'; key: string }
  | { kind: 'arts'; printed: string; part: DeckPart }
  | { kind: 'confirm'; text: string; yes: string; run: () => void };

interface DeckBuilderProps {
  /** The deck to open with; none starts a new one. */
  initial: Deck | null;
  /** Back to the setup screen. */
  onExit: () => void;
}

export function DeckBuilder({ initial, onExit }: DeckBuilderProps) {
  const [work, setWork] = useState<Work>(() => ({ deck: initial ?? emptyDeck(), past: [], future: [] }));
  const { deck } = work;
  // The deck as last saved or opened, to know when there's something to lose.
  const [clean, setClean] = useState(() => JSON.stringify(work.deck));
  const dirty = JSON.stringify(deck) !== clean;

  const [category, setCategory] = useState<BrowseTab>(deck.nexusLordName ? 'all' : 'nexusLords');
  const [filters, setFilters] = useState<CardFilters>(NO_FILTERS);
  /** Where a left click puts a card, and which list is on show. */
  const [part, setPart] = useState<DeckPart>('main');
  const [layer, setLayer] = useState<Layer | null>(null);
  /** On a phone the cards and the deck take turns. */
  const [showDeck, setShowDeck] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const messageTimer = useRef<number | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const shelf = useMyDecks();
  const { ownerId } = shelf;
  const moving = useMotion();
  const muted = useSoundSettings((s) => s.muted);

  // The Deck Builder's own music, and the board's card flick as the mouse
  // moves onto a card in the browser grid, the art picker or the deck list.
  // Buttons click and swoosh as on the setup screen (clickSoundFor,
  // hoverSoundFor); one whose press has its own sound is marked data-sfx="none".
  useMusicPlaylist(DECK_BUILDER_TRACKS);
  useCardHoverSound('.ed-tile, .ed-art-option, .ed-line');
  useEffect(() => {
    Object.values(ASCEND_AMBIENCE).forEach(preloadSfx);
    [SFX.deckAdd, SFX.click, SFX.hover, SFX.deckSelect].forEach(preloadSfx);
    return () => window.clearTimeout(messageTimer.current);
  }, []);

  // Every printed card, keyed by affinity+name — computed once, not
  // affinity-dependent, since deck entries can span the primary affinity
  // plus a splash (see getSplashAffinity).
  const index = useMemo(() => getUniversalCardIndex(), []);
  const printings = useMemo(() => groupPrintings(index.values()), [index]);
  const splashAffinity = useMemo(() => getSplashAffinity(deck, index), [deck, index]);
  // Cards can go in before a Lord is picked, and a Lord can be picked (or
  // changed) at any point — as long as it matches an affinity in the deck.
  const spellAffinities = useMemo(() => deckSpellAffinities(deck, index), [deck, index]);
  const allowedSpells = useMemo(() => getAllowedSpellAffinities(deck, index), [deck, index]);
  const allowedLords = useMemo(() => getAllowedLordAffinities(deck, index), [deck, index]);
  const lord = lordByName(deck.nexusLordName) ?? null;

  // Copies in the deck and sideboard together — the copy limit covers both.
  const copyCounts = useMemo(() => {
    const m = new Map<string, number>();
    allEntries(deck).forEach((e) => m.set(e.key, (m.get(e.key) ?? 0) + e.count));
    return m;
  }, [deck]);
  const validation = useMemo(() => validateDeck(deck), [deck]);

  const flash = (text: string) => {
    setMessage(text);
    window.clearTimeout(messageTimer.current);
    messageTimer.current = window.setTimeout(() => setMessage(null), 4200);
  };

  // ---- Changing the deck ----
  const change = useCallback((fn: (d: Deck) => Deck) => {
    setWork((w) => {
      const next = fn(w.deck);
      return next === w.deck ? w : { deck: next, past: [...w.past.slice(1 - UNDO_LIMIT), w.deck], future: [] };
    });
  }, []);
  const undo = () =>
    setWork((w) => {
      const to = w.past.at(-1);
      return to ? { deck: { ...to, name: w.deck.name }, past: w.past.slice(0, -1), future: [w.deck, ...w.future] } : w;
    });
  const redo = () =>
    setWork((w) => {
      const [to, ...rest] = w.future;
      return to ? { deck: { ...to, name: w.deck.name }, past: [...w.past, w.deck], future: rest } : w;
    });
  const renameDeck = (name: string) => setWork((w) => ({ ...w, deck: { ...w.deck, name } }));

  // The copy cap covers every art of the card, deck and sideboard together.
  const atCap = (d: Deck, tmpl: CardTemplate) => {
    if (isBasicLeyline(tmpl)) return false;
    const printed = printedKey(tmpl);
    const owned = allEntries(d).reduce((n, e) => {
      const card = index.get(e.key);
      return card && printedKey(card) === printed ? n + e.count : n;
    }, 0);
    return owned >= MAX_COPIES;
  };
  const sideFull = (d: Deck) => countOf(sideboardOf(d)) >= SIDEBOARD_MAX;

  /** Adds one copy to the main deck or the sideboard. */
  const addCard = (tmpl: CardTemplate, to: DeckPart) => {
    if (atCap(deck, tmpl)) {
      flash(`${MAX_COPIES} copies of ${tmpl.name} are already in this deck and its sideboard.`);
      return;
    }
    if (to === 'side' && sideFull(deck)) {
      flash(`The sideboard is full (${SIDEBOARD_MAX} cards).`);
      return;
    }
    // Only for a copy that will actually go in — checked against the deck as
    // rendered, since a sound can't go inside a state updater (which may run
    // twice).
    playSfx(SFX.deckAdd);
    change((d) => (atCap(d, tmpl) || (to === 'side' && sideFull(d)) ? d : withList(d, to, bump(listOf(d, to), cardKey(tmpl), 1))));
  };

  /** Takes one copy out of a list. */
  const removeCard = (key: string, from: DeckPart) => {
    if (!listOf(deck, from).some((e) => e.key === key)) return;
    playSfx(SFX.deckAdd);
    change((d) => (listOf(d, from).some((e) => e.key === key) ? withList(d, from, bump(listOf(d, from), key, -1)) : d));
  };

  /** Moves one copy between the main deck and the sideboard. */
  const moveCard = (key: string, from: DeckPart) => {
    const to = OTHER_PART[from];
    if (to === 'side' && sideFull(deck)) {
      flash(`The sideboard is full (${SIDEBOARD_MAX} cards).`);
      return;
    }
    if (listOf(deck, from).some((e) => e.key === key)) playSfx(SFX.deckAdd);
    change((d) => {
      if (!listOf(d, from).some((e) => e.key === key)) return d;
      if (to === 'side' && sideFull(d)) return d;
      const taken = withList(d, from, bump(listOf(d, from), key, -1));
      return withList(taken, to, bump(listOf(taken, to), key, 1));
    });
  };

  /** A card picked in the browser. One printed in several arts asks which first. */
  const pickCard = (tmpl: CardTemplate, to: DeckPart) => {
    const printed = printedKey(tmpl);
    if ((printings.get(printed)?.length ?? 0) > 1) setLayer({ kind: 'arts', printed, part: to });
    else addCard(tmpl, to);
  };

  const setNexusLord = (tmpl: CardTemplate) => {
    const newAffinity = tmpl.affinity;
    // The Lord has to match the deck (the browser only offers ones that do).
    if (!allowedLords.includes(newAffinity)) {
      flash(`A ${newAffinity} Nexus Lord doesn't match this deck's affinities (${allowedLords.join(', ')}).`);
      return;
    }
    // Choosing a Lord sounds its affinity's Ascend (the forest for Primal,
    // the surge for Chaos, and so on — see ASCEND_AMBIENCE); affinities without one
    // yet get the setup screen's select thump, and pick theirs up when it's added there.
    playSfx(ascendAmbienceFor(newAffinity) ?? SFX.deckSelect);
    // The deck's cards stay: the Lord's affinity is one they already use,
    // and the other one (if any) becomes the splash.
    change((d) => ({ ...d, nexusLordName: tmpl.name, affinity: newAffinity }));
    setFilters(NO_FILTERS);
    setCategory('creatures');
  };

  // Taking the Lord out takes its affinity with it: the deck's cards then
  // decide which Lords fit (getAllowedLordAffinities).
  const clearLord = () => change((d) => ({ ...d, nexusLordName: null, affinity: null }));
  const browseLords = () => {
    setFilters(NO_FILTERS);
    setCategory('nexusLords');
    setShowDeck(false);
  };

  // ---- Opening, saving, leaving ----
  /** Puts another deck on the table. `unsaved`: one that exists nowhere yet (an uploaded file). */
  const openDeck = (next: Deck, unsaved = false) => {
    setWork({ deck: next, past: [], future: [] });
    setClean(unsaved ? '' : JSON.stringify(next));
    setCategory(next.nexusLordName ? 'all' : 'nexusLords');
    setFilters(NO_FILTERS);
    setPart('main');
    setShowDeck(false);
    setLayer(null);
  };

  /** Does `run`, asking first if there are changes to lose. */
  const unlessDirty = (run: () => void, text = 'Leave without saving your latest changes?') => {
    if (dirty) setLayer({ kind: 'confirm', text, yes: 'Discard changes', run });
    else run();
  };
  const exit = () => unlessDirty(onExit);
  const startOver = () => unlessDirty(() => openDeck(emptyDeck()), 'Start a new deck and discard the current changes?');

  /** Saves to this browser, and to the account when signed in. False if it didn't all go through. */
  const save = async (): Promise<boolean> => {
    const name = deck.name.trim();
    if (!name) {
      flash('Enter a deck name before saving.');
      setShowDeck(true);
      nameRef.current?.focus();
      return false;
    }
    const saved = { ...deck, name };
    renameDeck(name);
    setSaving(true);
    try {
      saveDeck(saved, ownerId);
      if (ownerId) await saveCloudDeck(ownerId, saved);
    } catch (err) {
      const why = err instanceof Error ? err.message : 'the save failed';
      flash(ownerId ? `Saved in this browser, but not to your account: ${why}` : `Could not save: ${why}. Download a copy to keep this deck.`);
      return false;
    } finally {
      setSaving(false);
    }
    setClean(JSON.stringify(saved));
    shelf.refresh();
    // The deck picked on the setup screen, if this is it, follows the new version.
    const play = usePlayStore.getState();
    if (play.custom?.ownerId === ownerId && play.custom.deck.name === name) {
      if (!validation.valid) play.dropDeck();
      else if (play.source === 'mine') play.chooseDeck(saved, ownerId);
      else usePlayStore.setState({ custom: { deck: saved, ownerId } });
    }
    flash(
      validation.valid
        ? `Saved “${name}”${ownerId ? ' to your account' : ''}.`
        : `Saved “${name}” as a draft${ownerId ? ' in your account' : ''}. Find it under Open Deck, then Drafts.`,
    );
    return true;
  };
  const saveAndUse = async () => {
    if (!validation.valid || !(await save())) return;
    usePlayStore.getState().chooseDeck({ ...deck, name: deck.name.trim() }, ownerId);
    onExit();
  };

  const upload = async (file: File) => {
    try {
      const loaded = parseDeckText(await file.text());
      unlessDirty(() => {
        openDeck(loaded, true);
        flash('Opened the file. Save to keep it.');
      }, 'Open this file and discard the current changes?');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not read that file.');
    }
  };
  const chooseFile = () => fileInputRef.current?.click();

  const onKeyDown = (e: KeyboardEvent) => {
    if (layer || !(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 's') {
      e.preventDefault();
      if (!saving) void save();
    } else if (key === 'z' && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    }
  };

  const inspected = layer?.kind === 'card' ? index.get(layer.key) : undefined;
  const inspectedLord = inspected?.type === 'NexusLord' ? lordByName(inspected.name) : undefined;
  const inspect = (tmpl: CardTemplate) => setLayer({ kind: 'card', key: cardKey(tmpl) });
  const closeLayer = () => setLayer(null);
  const canDownload = !!deck.nexusLordName || allEntries(deck).length > 0;

  return (
    <div className={`pl pl-building${moving ? '' : ' pl-calm'}`} onKeyDown={onKeyDown} onClickCapture={clickSoundFor}>
      <Symbols />
      <div id="pl-content">
        <div id="pl-ed">
          <header className="ed-bar">
            <div className="ed-brand">
              <img src="/play/crest.svg" alt="" />
              <h2>Deck Builder</h2>
            </div>
            <div className="ed-tools" onPointerOver={hoverSoundFor}>
              <Tool icon="open" label="Open Deck" onClick={() => setLayer({ kind: 'shelf' })} />
              <Tool icon="upload" label="Upload" className="ed-filetool" onClick={chooseFile} />
              <Tool icon="download" label="Download" className="ed-filetool" disabled={!canDownload} onClick={() => downloadDeck(deck)} />
              <Tool icon="more" label="Deck options" className="ed-more" onClick={() => setLayer({ kind: 'options' })} />
              <Tool icon={muted ? 'sound-off' : 'sound-on'} label={muted ? 'Sound (off)' : 'Sound'} className="ed-sound" onClick={() => setLayer({ kind: 'settings' })} />
              <Tool icon="save" label={saving ? 'Saving…' : 'Save'} className="pl-primary" disabled={saving} onClick={() => void save()} />
              <Tool icon="close" label="Back to Play" className="ed-exit" onClick={exit} />
            </div>
          </header>

          <div className={`ed-main${showDeck ? ' ed-deck-mode' : ''}`}>
            <DeckCardBrowser
              category={category}
              onCategoryChange={setCategory}
              filters={filters}
              onFiltersChange={setFilters}
              allowedSpells={allowedSpells}
              allowedLords={allowedLords}
              spellAffinities={spellAffinities}
              lordAffinity={deck.affinity}
              splashAffinity={splashAffinity}
              lordName={deck.nexusLordName}
              copyCounts={copyCounts}
              part={part}
              onPartChange={setPart}
              onPick={pickCard}
              onPickLord={setNexusLord}
              onInspect={inspect}
            />
            <DeckList
              deck={deck}
              lord={lord}
              splashAffinity={splashAffinity}
              validation={validation}
              index={index}
              part={part}
              nameRef={nameRef}
              onPartChange={setPart}
              onRenameDeck={renameDeck}
              onAdd={(key, to) => {
                const tmpl = index.get(key);
                if (tmpl) addCard(tmpl, to);
              }}
              onRemove={removeCard}
              onMove={moveCard}
              onInspect={inspect}
              onChangeLord={browseLords}
              onClearLord={clearLord}
              canUndo={work.past.length > 0}
              canRedo={work.future.length > 0}
              onUndo={undo}
              onRedo={redo}
              onStartOver={startOver}
              saving={saving}
              onSaveAndUse={() => void saveAndUse()}
            />
          </div>

          <button type="button" className="ed-mobile" onClick={() => setShowDeck((v) => !v)}>
            <Icon name={showDeck ? 'stack' : 'list'} />
            {showDeck ? 'Browse cards' : `View deck · ${validation.totalCount}/${DECK_TARGET} · ${validation.sideboardCount}/${SIDEBOARD_MAX}`}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,text/plain"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
              e.target.value = '';
            }}
          />
          {message && (
            <div className="ed-note" role="status">
              {message}
            </div>
          )}

          {layer?.kind === 'shelf' && (
            <DeckShelf
              shelf={shelf}
              onOpen={(d) => unlessDirty(() => openDeck(d), 'Open another deck and discard the current changes?')}
              onDeleted={(d) => {
                const { custom, dropDeck } = usePlayStore.getState();
                if (custom?.ownerId === ownerId && custom.deck.name === d.name) dropDeck();
                // Gone from the shelf but still on the table: it's unsaved now.
                if (d.name === deck.name) setClean('');
              }}
              onClose={closeLayer}
            />
          )}
          {layer?.kind === 'options' && (
            <DeckLayer kind="options" title="Deck options" onClose={closeLayer}>
              <button
                type="button"
                className="pl-outline"
                onClick={() => {
                  closeLayer();
                  chooseFile();
                }}
              >
                <Icon name="upload" />
                Upload
              </button>
              <button
                type="button"
                className="pl-outline"
                disabled={!canDownload}
                onClick={() => {
                  closeLayer();
                  downloadDeck(deck);
                }}
              >
                <Icon name="download" />
                Download
              </button>
              <button type="button" className="pl-outline" onClick={() => setLayer({ kind: 'settings' })}>
                <Icon name={muted ? 'sound-off' : 'sound-on'} />
                Sound
              </button>
              <button type="button" className="pl-outline" onClick={startOver}>
                <Icon name="turn" />
                Start Over
              </button>
            </DeckLayer>
          )}
          {layer?.kind === 'settings' && <SettingsDialog onClose={closeLayer} />}
          {layer?.kind === 'confirm' && (
            <DeckLayer kind="confirm" title="Unsaved changes" onClose={closeLayer}>
              <p>{layer.text}</p>
              <div className="ed-actions">
                <button type="button" className="pl-outline" onClick={closeLayer}>
                  Keep editing
                </button>
                <button
                  type="button"
                  className="pl-primary"
                  onClick={() => {
                    closeLayer();
                    layer.run();
                  }}
                >
                  {layer.yes}
                </button>
              </div>
            </DeckLayer>
          )}
          {layer?.kind === 'arts' && (
            <ArtPicker
              arts={printings.get(layer.printed) ?? []}
              part={layer.part}
              counts={listOf(deck, layer.part)}
              canAdd={(art) => !atCap(deck, art) && !(layer.part === 'side' && sideFull(deck))}
              onAdd={addCard}
              onRemove={removeCard}
              onClose={closeLayer}
            />
          )}
          {inspectedLord && (
            <LordInspector
              lord={inspectedLord}
              onClose={closeLayer}
              onChoose={
                inspectedLord.fullName === deck.nexusLordName
                  ? undefined
                  : () => {
                      closeLayer();
                      setNexusLord(inspectedLord.card);
                    }
              }
            />
          )}
          {inspected && !inspectedLord && (
            <CardDetail
              tmpl={inspected}
              counts={{
                main: listOf(deck, 'main').find((e) => e.key === cardKey(inspected))?.count ?? 0,
                side: listOf(deck, 'side').find((e) => e.key === cardKey(inspected))?.count ?? 0,
              }}
              canAdd={{ main: !atCap(deck, inspected), side: !atCap(deck, inspected) && !sideFull(deck) }}
              onAdd={addCard}
              onRemove={removeCard}
              onClose={closeLayer}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Tool({ icon, label, className, disabled, onClick }: { icon: IconName; label: string; className?: string; disabled?: boolean; onClick: () => void }): ReactNode {
  return (
    <button type="button" className={className} title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
}
