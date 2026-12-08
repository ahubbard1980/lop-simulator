import { create } from 'zustand';
import type { AuthError, Session, User } from '@supabase/supabase-js';
import { authLinkArrival, isSupabaseConfigured, supabase } from './supabaseClient';

export type OAuthProvider = 'google' | 'discord' | 'twitch';

export interface AuthResult {
  error: string | null;
}

/** A message shown app-wide after arriving from an emailed link (AuthDialogs.tsx). */
export interface AuthNotice {
  tone: 'good' | 'bad';
  title: string;
  text: string;
}

interface AuthState {
  session: Session | null;
  user: User | null;
  /** False until the initial getSession() round-trip resolves — avoids a flash of "signed out" UI on load. */
  initialized: boolean;
  /** Arrived from a password-reset link: signed in just long enough to choose a new password. */
  recovering: boolean;
  notice: AuthNotice | null;

  /** `needsVerification`: the account exists but stays locked until the emailed link is clicked. */
  signUpWithPassword: (email: string, password: string, captchaToken?: string) => Promise<AuthResult & { needsVerification: boolean }>;
  /** `unconfirmed`: right password, but the email hasn't been verified yet. */
  signInWithPassword: (email: string, password: string, captchaToken?: string) => Promise<AuthResult & { unconfirmed: boolean }>;
  signInWithMagicLink: (email: string, captchaToken?: string) => Promise<AuthResult>;
  signInWithOAuth: (provider: OAuthProvider) => Promise<AuthResult>;
  resendVerification: (email: string, captchaToken?: string) => Promise<AuthResult>;
  sendPasswordReset: (email: string, captchaToken?: string) => Promise<AuthResult>;
  updatePassword: (password: string) => Promise<AuthResult>;
  finishRecovery: () => void;
  setNotice: (notice: AuthNotice | null) => void;
  signOut: () => Promise<void>;
}

const NOT_CONFIGURED = 'Accounts are not configured for this build.';

/** Where emailed links send the player back to: this same site. */
const returnUrl = () => window.location.origin;

/** Supabase's error, in words a player can act on. */
export function friendlyAuthError(error: AuthError | null | undefined): string | null {
  if (!error) return null;
  switch (error.code) {
    case 'invalid_credentials':
      return 'That email and password don’t match an account.';
    case 'email_not_confirmed':
      return 'Your email hasn’t been verified yet — click the link we emailed you.';
    case 'user_already_exists':
    case 'email_exists':
      return 'There’s already an account with that email. Sign in, or reset your password.';
    case 'weak_password':
      return 'That password is too weak — use at least 8 characters, with letters and numbers.';
    case 'same_password':
      return 'That’s your current password — choose a different one.';
    case 'email_address_invalid':
      return 'That doesn’t look like a valid email address.';
    case 'over_email_send_rate_limit':
      return 'Too many emails sent just now — wait a minute, then try again.';
    case 'over_request_rate_limit':
      return 'Too many attempts — wait a minute, then try again.';
    case 'captcha_failed':
      return 'The bot check didn’t go through — try it again.';
    case 'signup_disabled':
      return 'New accounts can’t be created right now.';
    case 'otp_expired':
      return 'That link has expired — request a new one.';
  }
  // "For security purposes, you can only request this after 42 seconds."
  if (/only request this after/i.test(error.message)) return 'Please wait a little before asking for another email.';
  if (/error sending .*email/i.test(error.message)) return 'We couldn’t send the email just now — try again in a few minutes.';
  // A server-side failure can come back with no message at all (literally "{}") —
  // usually the email couldn't be sent. Keep the details in the console for debugging.
  const msg = error.message?.trim();
  if (!msg || msg === '{}' || (error.status ?? 0) >= 500) {
    console.error('Auth request failed', error.status, error.code, error);
    return 'Something went wrong on our end — please try again in a few minutes.';
  }
  return msg;
}

export const useAuthStore = create<AuthState>((set) => ({
  session: null,
  user: null,
  initialized: !isSupabaseConfigured,
  recovering: false,
  notice: null,

  signUpWithPassword: async (email, password, captchaToken) => {
    if (!supabase) return { error: NOT_CONFIGURED, needsVerification: false };
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: returnUrl(), captchaToken },
    });
    // With "Confirm email" on, no session comes back until the link is clicked.
    // (Signing up with an email that already has an account looks exactly the
    // same — Supabase doesn't say, so nobody can probe which emails are taken.)
    return { error: friendlyAuthError(error), needsVerification: !error && !data.session };
  },

  signInWithPassword: async (email, password, captchaToken) => {
    if (!supabase) return { error: NOT_CONFIGURED, unconfirmed: false };
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } });
    return { error: friendlyAuthError(error), unconfirmed: error?.code === 'email_not_confirmed' };
  },

  signInWithMagicLink: async (email, captchaToken) => {
    if (!supabase) return { error: NOT_CONFIGURED };
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: returnUrl(), captchaToken } });
    return { error: friendlyAuthError(error) };
  },

  // Google/Discord/Twitch all go through the same call — Supabase only needs
  // the provider name, the rest of the OAuth flow is identical.
  signInWithOAuth: async (provider) => {
    if (!supabase) return { error: NOT_CONFIGURED };
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: returnUrl() },
    });
    return { error: friendlyAuthError(error) };
  },

  resendVerification: async (email, captchaToken) => {
    if (!supabase) return { error: NOT_CONFIGURED };
    const { error } = await supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: returnUrl(), captchaToken } });
    return { error: friendlyAuthError(error) };
  },

  sendPasswordReset: async (email, captchaToken) => {
    if (!supabase) return { error: NOT_CONFIGURED };
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: returnUrl(), captchaToken });
    return { error: friendlyAuthError(error) };
  },

  updatePassword: async (password) => {
    if (!supabase) return { error: NOT_CONFIGURED };
    const { error } = await supabase.auth.updateUser({ password });
    return { error: friendlyAuthError(error) };
  },

  finishRecovery: () => set({ recovering: false }),
  setNotice: (notice) => set({ notice }),

  signOut: async () => {
    if (!supabase) return;
    set({ recovering: false });
    await supabase.auth.signOut();
  },
}));

/** What a bad emailed link means, for the notice. */
function linkErrorNotice(code: string | null, description: string | null): AuthNotice {
  if (code === 'otp_expired') {
    return {
      tone: 'bad',
      title: 'That link has expired',
      text: 'Email links only work once, for a limited time. Open Sign In to request a fresh one.',
    };
  }
  return { tone: 'bad', title: 'That link didn’t work', text: description ?? 'Open Sign In to request a fresh one.' };
}

if (isSupabaseConfigured && supabase) {
  // Arrived from an emailed link: say what happened once the session settles.
  if (authLinkArrival.error) {
    useAuthStore.setState({ notice: linkErrorNotice(authLinkArrival.errorCode, authLinkArrival.error) });
    // Leave a clean URL behind, so a reload doesn't show it again.
    window.history.replaceState(null, '', window.location.pathname);
  }
  if (authLinkArrival.type === 'recovery') useAuthStore.setState({ recovering: true });

  supabase.auth.getSession().then(({ data }) => {
    useAuthStore.setState({ session: data.session, user: data.session?.user ?? null, initialized: true });
    if (data.session && authLinkArrival.type === 'signup') {
      useAuthStore.setState({
        notice: { tone: 'good', title: 'Email verified', text: 'Your account is ready — you’re signed in.' },
      });
    }
  });
  supabase.auth.onAuthStateChange((event, session) => {
    useAuthStore.setState({ session, user: session?.user ?? null, initialized: true });
    if (event === 'PASSWORD_RECOVERY') useAuthStore.setState({ recovering: true });
    if (event === 'SIGNED_OUT') useAuthStore.setState({ recovering: false });
  });
}
