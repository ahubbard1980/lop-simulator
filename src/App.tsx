import { lazy, Suspense, useState } from 'react';
import { useGameStore } from './engine/store';
import { Board } from './components/Board';
import { DeckBuilder } from './components/DeckBuilder';
import { SiteHeader } from './components/SiteHeader';
import { PlayScreen } from './play/PlayScreen';
import type { Deck } from './deck/types';
import { TutorialLayer } from './tutorial/TutorialLayer';
import { useTutorialStore } from './tutorial/tutorialStore';

// Lazy-loaded (not a static import like every other screen here) because it
// pulls in jsPDF/JSZip for the print-download feature — admin-only code
// that would otherwise add ~500KB to the bundle every regular player
// downloads on first load, just to reach the setup screen.
const CardEditor = lazy(() => import('./components/CardEditor').then((m) => ({ default: m.CardEditor })));

type Screen =
  | { name: 'setup' }
  /** `deck`: the one to open with, or null for a new one. */
  | { name: 'deckBuilder'; deck: Deck | null }
  | { name: 'cardEditor' };

function App() {
  const state = useGameStore((s) => s.state);
  const [screen, setScreen] = useState<Screen>({ name: 'setup' });
  const inTutorial = useTutorialStore((s) => s.active);
  const toSetup = () => setScreen({ name: 'setup' });

  if (state) {
    return (
      <>
        <Board />
        {inTutorial && <TutorialLayer />}
      </>
    );
  }

  if (screen.name === 'deckBuilder') return <DeckBuilder initial={screen.deck} onExit={toSetup} />;

  if (screen.name === 'cardEditor') {
    return (
      <div className="app-shell">
        <SiteHeader onPlayClick={toSetup} />
        <div className="app-content">
          <Suspense fallback={<div className="card-editor-empty">Loading…</div>}>
            <CardEditor />
          </Suspense>
        </div>
      </div>
    );
  }

  return <PlayScreen onOpenDeckBuilder={(deck) => setScreen({ name: 'deckBuilder', deck })} onOpenCardEditor={() => setScreen({ name: 'cardEditor' })} />;
}

export default App;
