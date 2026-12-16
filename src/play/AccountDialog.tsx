import { SignInPanel } from '../components/AccountMenu';
import { useAuthStore } from '../net/authStore';
import { Dialog } from './Dialog';

/** Signing in, or the signed-in account. `forOnline`: opened from "Sign In to Play". */
export function AccountDialog({ forOnline, onClose }: { forOnline?: boolean; onClose: () => void }) {
  const user = useAuthStore((s) => s.user);
  return (
    <Dialog id="pl-dialog" className="pl-notice pl-account" labelledBy="pl-dialogName" onClose={onClose}>
      <div id="pl-content">
        <p className="pl-eyebrow">{forOnline && !user ? 'Online play' : 'Your account'}</p>
        <h2 id="pl-dialogName">{user ? 'Signed in' : forOnline ? 'Sign in to play' : 'Sign in'}</h2>
        {user ? (
          <>
            <p className="pl-signed-as">{user.email}</p>
            <p className="pl-hint">Your decks and settings are kept in this account.</p>
            <button
              type="button"
              className="pl-outline"
              onClick={() => {
                void useAuthStore.getState().signOut();
                onClose();
              }}
            >
              Sign Out
            </button>
          </>
        ) : (
          <>
            <p className="pl-hint pl-account-why">
              {forOnline ? 'Host a match or join a friend with a room code. Your setup stays as it is.' : 'Keep your decks in your account and play friends online.'}
            </p>
            <SignInPanel onDone={onClose} />
          </>
        )}
      </div>
    </Dialog>
  );
}
