import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isSupabaseConfigured } from '../net/supabaseClient';
import { useAuthStore, type AuthResult, type OAuthProvider } from '../net/authStore';
import { BotCheck, PasswordInput, PasswordRules } from './AuthFields';
import { looksLikeEmail, passwordOk, TURNSTILE_SITE_KEY } from './authRules';
import { UserIcon } from './icons';

const OAUTH_PROVIDERS: { id: OAuthProvider; label: string; accent: string }[] = [
  { id: 'google', label: 'Google', accent: '#4285f4' },
  { id: 'discord', label: 'Discord', accent: '#5865f2' },
  { id: 'twitch', label: 'Twitch', accent: '#9146ff' },
];

/** How long before another email can be asked for (s) — Supabase refuses sooner anyway. */
const RESEND_COOLDOWN_S = 60;

type View = 'signin' | 'signup' | 'forgot' | 'magic' | 'sent';
/** What the "check your inbox" screen is waiting on. */
type Sent = 'verify' | 'reset' | 'magic';

const SENT_COPY: Record<Sent, { title: string; text: (email: string) => ReactNode; resend: string }> = {
  verify: {
    title: 'Verify your email',
    text: (email) => (
      <>
        We sent a link to <b>{email}</b>. Click it to activate your account — then you’re signed in. If you already had an
        account with this email, sign in or reset your password instead.
      </>
    ),
    resend: 'Resend verification email',
  },
  reset: {
    title: 'Check your inbox',
    text: (email) => (
      <>
        If there’s an account for <b>{email}</b>, a link to reset your password is on its way. It works once, for a limited time.
      </>
    ),
    resend: 'Send it again',
  },
  magic: {
    title: 'Check your inbox',
    text: (email) => (
      <>
        We sent a sign-in link to <b>{email}</b>. Open it on this device to sign in.
      </>
    ),
    resend: 'Send it again',
  },
};

/**
 * Signing in, creating an account, and the emailed links, on one panel. Shown
 * in a dropdown by AccountMenu and in a window by play/AccountDialog.tsx.
 */
export function SignInPanel({ onDone }: { onDone: () => void }) {
  const auth = useAuthStore.getState;

  const [view, setView] = useState<View>('signin');
  const [sent, setSent] = useState<Sent>('verify');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Signed in with the right password, but the email isn't verified yet. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  // Count the resend cooldown down.
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const go = (next: View) => {
    setView(next);
    setPassword('');
    setConfirm('');
    setError(null);
    setUnconfirmed(false);
  };

  /** Runs one request, with the spinner, the error, and a fresh bot-check token afterwards. */
  const run = async <R extends AuthResult>(request: () => Promise<R>): Promise<R> => {
    setPending(true);
    setError(null);
    const result = await request();
    setPending(false);
    if (TURNSTILE_SITE_KEY) setCaptchaReset((n) => n + 1);
    setError(result.error);
    return result;
  };

  const showSent = (kind: Sent) => {
    setSent(kind);
    setCooldown(RESEND_COOLDOWN_S);
    go('sent');
  };

  const token = captcha ?? undefined;
  const needsCaptcha = !!TURNSTILE_SITE_KEY && !captcha;
  const emailOk = looksLikeEmail(email);
  const cleanEmail = email.trim();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    if (view === 'signin') {
      setUnconfirmed(false);
      void run(() => auth().signInWithPassword(cleanEmail, password, token)).then((r) => {
        setUnconfirmed(r.unconfirmed);
        if (!r.error) onDone();
      });
    } else if (view === 'signup') {
      void run(() => auth().signUpWithPassword(cleanEmail, password, token)).then((r) => {
        if (r.error) return;
        if (r.needsVerification) showSent('verify');
        else onDone();
      });
    } else if (view === 'forgot') {
      void run(() => auth().sendPasswordReset(cleanEmail, token)).then((r) => !r.error && showSent('reset'));
    } else if (view === 'magic') {
      void run(() => auth().signInWithMagicLink(cleanEmail, token)).then((r) => !r.error && showSent('magic'));
    }
  };

  const resend = () => {
    const request =
      sent === 'verify'
        ? () => auth().resendVerification(cleanEmail, token)
        : sent === 'reset'
          ? () => auth().sendPasswordReset(cleanEmail, token)
          : () => auth().signInWithMagicLink(cleanEmail, token);
    void run(request).then((r) => !r.error && setCooldown(RESEND_COOLDOWN_S));
  };

  const resendFromSignIn = () => {
    void run(() => auth().resendVerification(cleanEmail, token)).then((r) => !r.error && showSent('verify'));
  };

  const canSubmit =
    !pending &&
    !needsCaptcha &&
    emailOk &&
    (view === 'signin'
      ? password.length > 0
      : view === 'signup'
        ? passwordOk(password) && password === confirm
        : true);

  const emailField = (
    <input
      className="account-input"
      type="email"
      placeholder="Email"
      autoComplete="email"
      autoFocus={!email}
      value={email}
      onChange={(e) => setEmail(e.target.value)}
    />
  );

  const oauth = (
    <>
      <div className="account-divider">
        <span>{view === 'signup' ? 'or sign up with' : 'or continue with'}</span>
      </div>
      <div className="account-oauth-list">
        {OAUTH_PROVIDERS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="account-oauth-btn"
            style={{ borderLeftColor: p.accent }}
            disabled={pending}
            onClick={() => void run(() => auth().signInWithOAuth(p.id))}
          >
            {p.label}
          </button>
        ))}
      </div>
    </>
  );

  const botCheck = <BotCheck key={view} onToken={setCaptcha} resetKey={captchaReset} />;

  let body: ReactNode;
  if (view === 'sent') {
    const copy = SENT_COPY[sent];
    body = (
      <div className="account-sent">
        <div className="account-title">{copy.title}</div>
        <p className="account-text">{copy.text(cleanEmail)}</p>
        <p className="account-hint">Nothing there? Check your spam folder.</p>
        {error && <div className="account-error">{error}</div>}
        {botCheck}
        <button type="button" className="account-secondary" disabled={pending || cooldown > 0 || needsCaptcha} onClick={resend}>
          {cooldown > 0 ? `${copy.resend} (${cooldown}s)` : copy.resend}
        </button>
        <button type="button" className="account-link" onClick={() => go('signin')}>
          Back to sign in
        </button>
      </div>
    );
  } else if (view === 'forgot' || view === 'magic') {
    body = (
      <form className="account-form" onSubmit={submit} noValidate>
        <div className="account-title">{view === 'forgot' ? 'Reset your password' : 'Sign in with an email link'}</div>
        <p className="account-text">
          {view === 'forgot'
            ? 'Enter your account’s email and we’ll send you a link to choose a new password.'
            : 'No password needed — we’ll email you a link that signs you straight in.'}
        </p>
        {emailField}
        {error && <div className="account-error">{error}</div>}
        {botCheck}
        <button type="submit" className="account-primary" disabled={!canSubmit}>
          {pending ? 'Sending…' : view === 'forgot' ? 'Send reset link' : 'Send sign-in link'}
        </button>
        <button type="button" className="account-link" onClick={() => go('signin')}>
          Back to sign in
        </button>
      </form>
    );
  } else {
    const signup = view === 'signup';
    body = (
      <>
        <div className="account-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={!signup} className={signup ? '' : 'active'} onClick={() => go('signin')}>
            Sign In
          </button>
          <button type="button" role="tab" aria-selected={signup} className={signup ? 'active' : ''} onClick={() => go('signup')}>
            Create Account
          </button>
        </div>
        <form className="account-form" onSubmit={submit} noValidate>
          {emailField}
          {email.length > 3 && !emailOk && signup && <div className="account-hint">Enter a full email address.</div>}
          <PasswordInput
            value={password}
            onChange={setPassword}
            placeholder={signup ? 'Choose a password' : 'Password'}
            autoComplete={signup ? 'new-password' : 'current-password'}
          />
          {signup ? (
            <>
              <PasswordRules password={password} />
              <PasswordInput value={confirm} onChange={setConfirm} placeholder="Confirm password" autoComplete="new-password" />
              {confirm.length > 0 && confirm !== password && <div className="account-hint is-bad">Passwords don’t match.</div>}
            </>
          ) : (
            <button type="button" className="account-link account-forgot" onClick={() => go('forgot')}>
              Forgot password?
            </button>
          )}
          {error && <div className="account-error">{error}</div>}
          {unconfirmed && (
            <button type="button" className="account-secondary" disabled={pending || needsCaptcha} onClick={resendFromSignIn}>
              Resend verification email
            </button>
          )}
          {botCheck}
          <button type="submit" className="account-primary" disabled={!canSubmit}>
            {pending ? (signup ? 'Creating account…' : 'Signing in…') : signup ? 'Create Account' : 'Sign In'}
          </button>
          {signup ? (
            <p className="account-hint">We’ll email you a link to verify your address before your account is active.</p>
          ) : (
            <button type="button" className="account-link" onClick={() => go('magic')}>
              Email me a sign-in link instead
            </button>
          )}
        </form>
        {oauth}
      </>
    );
  }

  return body;
}

/** The site header's account button: Sign In with its dropdown, or who's signed in. */
export function AccountMenu() {
  const user = useAuthStore((s) => s.user);
  const initialized = useAuthStore((s) => s.initialized);
  const auth = useAuthStore.getState;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Click outside or Escape closes the panel.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!isSupabaseConfigured || !initialized) return null;

  if (user) {
    return (
      <div className="account-signed-in" title={user.email}>
        <UserIcon className="account-user-icon" />
        <span className="account-email">{user.email}</span>
        <button onClick={() => void auth().signOut()}>Sign Out</button>
      </div>
    );
  }

  return (
    <div className="account-wrap" ref={wrapRef}>
      <button className="account-signin-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <UserIcon className="account-user-icon" />
        Sign In
      </button>
      {open && (
        <div className="account-panel">
          <SignInPanel onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
