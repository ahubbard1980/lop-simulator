import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAuthStore } from '../net/authStore';
import { isSupabaseConfigured } from '../net/supabaseClient';
import { PasswordInput, PasswordRules } from './AuthFields';
import { passwordOk } from './authRules';

// App-wide auth moments that don't belong to the sign-in panel: arriving from
// a password-reset link (choose a new password), and a word about any other
// emailed link — "email verified", or "that link has expired".

const NOTICE_MS = 7000;

export function AuthDialogs() {
  const recovering = useAuthStore((s) => s.recovering);
  const user = useAuthStore((s) => s.user);
  const notice = useAuthStore((s) => s.notice);

  // Notices clear themselves after a while.
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => useAuthStore.getState().setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [notice]);

  if (!isSupabaseConfigured) return null;
  return createPortal(
    <>
      {recovering && user && <NewPasswordDialog email={user.email ?? ''} />}
      {notice && (
        <div className={`auth-notice is-${notice.tone}`} role="status">
          <div>
            <b>{notice.title}</b>
            <span>{notice.text}</span>
          </div>
          <button type="button" aria-label="Dismiss" onClick={() => useAuthStore.getState().setNotice(null)}>
            ×
          </button>
        </div>
      )}
    </>,
    document.body,
  );
}

function NewPasswordDialog({ email }: { email: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending || !passwordOk(password) || password !== confirm) return;
    setPending(true);
    setError(null);
    const { error: err } = await useAuthStore.getState().updatePassword(password);
    setPending(false);
    if (err) {
      setError(err);
      return;
    }
    const s = useAuthStore.getState();
    s.finishRecovery();
    s.setNotice({ tone: 'good', title: 'Password updated', text: 'You’re signed in with your new password.' });
  };

  // Not changing it after all: leave signed out, so the reset link's session isn't left lying around.
  const cancel = () => void useAuthStore.getState().signOut();

  return (
    <div className="zone-overlay-backdrop auth-dialog-backdrop">
      <form className="zone-overlay auth-dialog" onSubmit={(e) => void submit(e)} noValidate role="dialog" aria-modal="true" aria-label="Choose a new password">
        <div className="account-title">Choose a new password</div>
        <p className="account-text">
          For <b>{email}</b>. You’ll stay signed in once it’s saved.
        </p>
        <PasswordInput value={password} onChange={setPassword} placeholder="New password" autoComplete="new-password" autoFocus />
        <PasswordRules password={password} />
        <PasswordInput value={confirm} onChange={setConfirm} placeholder="Confirm new password" autoComplete="new-password" />
        {confirm.length > 0 && confirm !== password && <div className="account-hint is-bad">Passwords don’t match.</div>}
        {error && <div className="account-error">{error}</div>}
        <div className="auth-dialog-actions">
          <button type="button" className="account-link" onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="account-primary" disabled={pending || !passwordOk(password) || password !== confirm}>
            {pending ? 'Saving…' : 'Save password'}
          </button>
        </div>
      </form>
    </div>
  );
}
