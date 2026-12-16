import { useState, type CSSProperties } from 'react';
import type { Deck } from '../deck/types';
import { sideboardOf } from '../deck/types';
import { validateDeck } from '../deck/validate';
import { LORDS, lordByName, portraitStyle, starterFor, starterTitle } from '../play/lords';
import { Icon, Sigil } from '../play/Symbols';
import { freeDeckName, type MyDeck, type useMyDecks } from '../play/useMyDecks';
import { DeckLayer } from './DeckLayer';

type Tab = 'saved' | 'drafts' | 'starters';

interface DeckShelfProps {
  shelf: ReturnType<typeof useMyDecks>;
  onOpen: (deck: Deck) => void;
  onDeleted: (deck: Deck) => void;
  onClose: () => void;
}

/**
 * Open Deck: the player's saved decks, the unfinished ones among them, and
 * the starter decks (opened as a copy under a new name). A draft is just a
 * saved deck that isn't ready to play yet — there's one store for both.
 */
export function DeckShelf({ shelf, onOpen, onDeleted, onClose }: DeckShelfProps) {
  const { decks, loading, error, ownerId, remove } = shelf;
  const finished = decks.filter((d) => validateDeck(d.deck).valid);
  const drafts = decks.filter((d) => !finished.includes(d));
  const [picked, setTab] = useState<Tab | null>(null);
  const tab = picked ?? (finished.length > 0 || loading ? 'saved' : drafts.length > 0 ? 'drafts' : 'starters');
  /** The deck whose delete button was pressed once: it asks again before it goes. */
  const [deleting, setDeleting] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'saved', label: 'Saved decks', count: finished.length },
    { id: 'drafts', label: 'Drafts', count: drafts.length },
    { id: 'starters', label: 'Starters', count: LORDS.filter(starterFor).length },
  ];

  const shown: (MyDeck & { starter?: boolean })[] =
    tab === 'starters'
      ? LORDS.flatMap((lord) => {
          const deck = starterFor(lord);
          return deck ? [{ deck: { ...deck, name: starterTitle(lord) }, cloud: false, starter: true }] : [];
        })
      : tab === 'drafts'
        ? drafts
        : finished;

  const hint =
    tab === 'starters'
      ? 'Choose a starter to edit a copy.'
      : loading
        ? 'Loading your decks…'
        : shown.length === 0
          ? tab === 'drafts'
            ? 'Save an unfinished list to keep a draft here.'
            : 'No saved decks yet. Open a starter to begin.'
          : ownerId
            ? 'These decks are saved to your account.'
            : 'These decks are saved in this browser.';

  const open = ({ deck, starter }: MyDeck & { starter?: boolean }) => {
    const copy = structuredClone(deck);
    onOpen(starter ? { ...copy, name: freeDeckName(copy.name, decks) } : copy);
  };
  const confirmDelete = async (entry: MyDeck) => {
    setProblem(null);
    try {
      await remove(entry);
      onDeleted(entry.deck);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Could not delete that deck.');
    }
    setDeleting(null);
  };

  return (
    <DeckLayer kind="shelf" title="Open Deck" onClose={onClose}>
      <div className="ds-tabs" role="group" aria-label="Deck source">
        {tabs.map(({ id, label, count }) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => {
              setTab(id);
              setDeleting(null);
            }}
          >
            {label} <small>{count}</small>
          </button>
        ))}
      </div>
      <p className="ds-hint">{hint}</p>
      {(problem ?? (tab !== 'starters' ? error : null)) && (
        <p className="ed-error" role="alert">
          {problem ?? error}
        </p>
      )}
      <div className="ds-rows">
        {shown.map((entry) => {
          const { deck, cloud, starter } = entry;
          const lord = lordByName(deck.nexusLordName);
          const main = deck.entries.reduce((n, e) => n + e.count, 0);
          const side = sideboardOf(deck).reduce((n, e) => n + e.count, 0);
          if (deleting === deck.name && !starter) {
            return (
              <div className="ds-row ds-asking" key={deck.name} role="alertdialog" aria-label={`Delete ${deck.name}?`}>
                <span>
                  Delete “{deck.name}”{cloud ? ' from your account' : ''}? This can’t be undone.
                </span>
                <button type="button" className="ds-plain" onClick={() => setDeleting(null)}>
                  Keep
                </button>
                <button type="button" className="ds-plain ds-delete" autoFocus onClick={() => void confirmDelete(entry)}>
                  Delete
                </button>
              </div>
            );
          }
          return (
            <div className="ds-row" key={deck.name}>
              <button type="button" onClick={() => open(entry)}>
                {lord ? <span className="pl-portrait" style={portraitStyle(lord)} /> : <img src="/play/crest.svg" alt="" />}
                <span>
                  <b>{deck.name}</b>
                  <small>
                    {lord ? (
                      <>
                        <span className="pl-mark" style={{ '--pl-tone': lord.tint } as CSSProperties}>
                          <Sigil affinity={lord.affinity} />
                        </span>
                        {lord.fullName}
                      </>
                    ) : (
                      'No Nexus Lord'
                    )}
                    {ownerId && !cloud && !starter && !loading && ' · This browser only'}
                  </small>
                </span>
                <span className="ds-totals">
                  {main} main<small>{side} side</small>
                </span>
              </button>
              {!starter && (
                <button type="button" className="ds-x" aria-label={`Delete ${deck.name}`} title="Delete" onClick={() => setDeleting(deck.name)}>
                  <Icon name="close" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </DeckLayer>
  );
}
