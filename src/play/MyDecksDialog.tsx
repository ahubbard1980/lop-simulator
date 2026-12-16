import type { Deck } from '../deck/types';
import { validateDeck } from '../deck/validate';
import { Dialog } from './Dialog';
import { lordByName, portraitStyle } from './lords';
import { Icon } from './Symbols';
import type { useMyDecks } from './useMyDecks';

interface MyDecksDialogProps {
  shelf: ReturnType<typeof useMyDecks>;
  onChoose: (deck: Deck) => void;
  onEdit: (deck: Deck) => void;
  onCreate: () => void;
  onStarter: () => void;
  onClose: () => void;
}

/** Choosing one of the player's own decks to play. Unfinished ones can be opened but not played. */
export function MyDecksDialog({ shelf, onChoose, onEdit, onCreate, onStarter, onClose }: MyDecksDialogProps) {
  const { decks, loading, error, ownerId } = shelf;
  return (
    <Dialog id="pl-dialog" className="pl-saved" labelledBy="pl-dialogName" onClose={onClose}>
      <div id="pl-content">
        <p className="pl-eyebrow">Your collection</p>
        <h2 id="pl-dialogName">My Decks</h2>
        <p className="pl-hint">
          {error ??
            (loading
              ? 'Loading your decks…'
              : decks.length === 0
                ? 'No saved decks yet. Start with a starter deck and make it your own.'
                : ownerId
                  ? 'These decks are saved to your account.'
                  : 'These decks are saved in this browser.')}
        </p>
        {decks.length > 0 && (
          <div className="pl-savedlist">
            {decks.map(({ deck, cloud }) => {
              const lord = lordByName(deck.nexusLordName);
              const { valid, errors, totalCount } = validateDeck(deck);
              return (
                <div className="pl-slot" key={deck.name}>
                  <button type="button" data-sfx="deckSelect" disabled={!valid} title={valid ? undefined : errors.join(' ')} onClick={() => onChoose(deck)}>
                    {lord ? <span className="pl-portrait" style={portraitStyle(lord)} /> : <img className="pl-noface" src="/play/crest.svg" alt="" />}
                    <span>
                      {deck.name}
                      <small>
                        {lord?.name ?? 'No Nexus Lord'} · {totalCount} cards
                        {!valid && ' · Unfinished'}
                        {ownerId && !cloud && !loading && ' · This browser only'}
                      </small>
                    </span>
                  </button>
                  <button type="button" aria-label={`Edit ${deck.name}`} onClick={() => onEdit(deck)}>
                    Edit
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <button type="button" className="pl-primary" onClick={onCreate}>
          <Icon name="stack" />
          Create a Deck
        </button>
        <button type="button" className="pl-plain" onClick={onStarter}>
          Use a Starter Deck
        </button>
      </div>
    </Dialog>
  );
}
