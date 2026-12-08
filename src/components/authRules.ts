// Rules and plumbing shared by the sign-in panel (AccountMenu.tsx), the
// "choose a new password" dialog (AuthDialogs.tsx) and AuthFields.tsx.

/** What a new password must have. Set Supabase's own minimum to match (SUPABASE_SETUP.md §4). */
export const PASSWORD_RULES: { label: string; test: (pw: string) => boolean }[] = [
  { label: 'At least 8 characters', test: (pw) => pw.length >= 8 },
  { label: 'A letter', test: (pw) => /[a-z]/i.test(pw) },
  { label: 'A number', test: (pw) => /\d/.test(pw) },
];
export const passwordOk = (pw: string) => PASSWORD_RULES.every((r) => r.test(pw));

export const looksLikeEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

// --- Bot check (Cloudflare Turnstile) ---------------------------------------
// Off unless VITE_TURNSTILE_SITE_KEY is set — and once it is, Supabase's own
// CAPTCHA protection must be switched on with the matching secret (see
// SUPABASE_SETUP.md §4), which then requires a token on every sign-up,
// sign-in and emailed-link request.

export const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || null;

export interface Turnstile {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let scriptLoad: Promise<Turnstile> | null = null;
export function loadTurnstile(): Promise<Turnstile> {
  if (!scriptLoad) {
    scriptLoad = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')));
      s.onerror = () => {
        scriptLoad = null;
        reject(new Error('turnstile failed to load'));
      };
      document.head.appendChild(s);
    });
  }
  return scriptLoad;
}
