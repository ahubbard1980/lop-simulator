import { Component, type ReactNode } from 'react';
import { useGameStore } from '../engine/store';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { reportError } from '../report';

// Without one of these, anything that fails while drawing takes the whole
// page with it: a blank screen, mid-match.

interface Props {
  /** What this holds, for the report. */
  name: string;
  /** Shown in its place if it fails. Nothing at all, by default: right for what only decorates. */
  fallback?: ReactNode;
  children: ReactNode;
}

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    reportError(`draw: ${this.props.name}`, error);
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

/** The whole page failed. Online, the match is safe on the server: reloading comes back to it. */
export function PageFailed() {
  const online = !!useMultiplayerStore.getState().mySeat;
  const leave = () => {
    if (online) useMultiplayerStore.getState().leaveNetGame();
    else useGameStore.getState().leaveGame();
    window.location.reload();
  };
  return (
    <div className="page-failed" role="alert">
      <h1>Something went wrong</h1>
      <p>{online ? 'Your match is saved. Reload to pick it up where you left off.' : 'Reload the page to carry on.'}</p>
      <div className="page-failed-actions">
        <button type="button" className="btn-gold" onClick={() => window.location.reload()}>
          Reload
        </button>
        {online && (
          <button type="button" className="page-failed-leave" onClick={leave}>
            Leave Match
          </button>
        )}
      </div>
    </div>
  );
}
