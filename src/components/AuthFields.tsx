import { useEffect, useRef, useState } from 'react';
import { loadTurnstile, PASSWORD_RULES, TURNSTILE_SITE_KEY, type Turnstile } from './authRules';

// Form pieces shared by the sign-in panel (AccountMenu.tsx) and the "choose a
// new password" dialog (AuthDialogs.tsx).

/** A password field with a show/hide toggle. */
export function PasswordInput({
  value,
  onChange,
  placeholder,
  autoComplete,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  autoComplete: 'current-password' | 'new-password';
  autoFocus?: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="account-password">
      <input
        className="account-input"
        type={shown ? 'text' : 'password'}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="account-password-toggle"
        onClick={() => setShown((s) => !s)}
        aria-label={shown ? 'Hide password' : 'Show password'}
        tabIndex={-1}
      >
        {shown ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}

/** Ticks off each password rule as it's met. */
export function PasswordRules({ password }: { password: string }) {
  return (
    <ul className="account-rules">
      {PASSWORD_RULES.map((r) => (
        <li key={r.label} className={r.test(password) ? 'is-met' : undefined}>
          {r.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * The bot check, when it's switched on. Hands its token up as soon as the
 * visitor passes (null while there isn't a valid one); bump `resetKey` after
 * each request that used the token, since each one is good for a single use.
 */
export function BotCheck({ onToken, resetKey }: { onToken: (token: string | null) => void; resetKey: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: Turnstile; id: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let live = true;
    loadTurnstile()
      .then((api) => {
        if (!live || !ref.current) return;
        const id = api.render(ref.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: 'dark',
          size: 'flexible',
          callback: (token: string) => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => onTokenRef.current(null),
        });
        widget.current = { api, id };
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey === 0 || !widget.current) return;
    onTokenRef.current(null);
    widget.current.api.reset(widget.current.id);
  }, [resetKey]);

  if (!TURNSTILE_SITE_KEY) return null;
  if (failed) return <div className="account-error">The bot check couldn’t load — check your connection and reopen this panel.</div>;
  return <div ref={ref} className="account-botcheck" />;
}
