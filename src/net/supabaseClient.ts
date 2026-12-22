import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

// Accounts/cloud sync are opt-in infrastructure, not a hard dependency — the
// Deck Builder is fully usable in guest (localStorage-only) mode. Without
// .env.local configured (see SUPABASE_SETUP.md), `supabase` stays null and
// every net/-consuming feature checks isSupabaseConfigured and no-ops rather
// than throwing, so a clone of this repo works out of the box.
export const isSupabaseConfigured = Boolean(url && anonKey);

/**
 * What an emailed auth link brought the player here for, read before the
 * client below consumes (and clears) it from the URL: `type` is signup
 * (verifying their email), recovery (resetting their password), magiclink…;
 * `error` is set when the link was bad — expired, or already used.
 */
export const authLinkArrival: { type: string | null; error: string | null; errorCode: string | null } = (() => {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(window.location.search);
  return {
    type: params.get('type'),
    error: params.get('error_description') ?? query.get('error_description'),
    errorCode: params.get('error_code') ?? query.get('error_code'),
  };
})();

/**
 * While in a match, nothing is asked of the database as a signed-out visitor.
 *
 * A sign-in lasts an hour and is then renewed. If that can't be done at once
 * (a dropped connection, the sign-in service having a bad moment), the
 * Supabase client goes ahead with the request as nobody in particular. The
 * database then refuses the player's move as not theirs, or answers that the
 * match has no moves. Failing here instead leaves the move in the queue, to
 * go out once they're signed in again (roomActions.ts's outbox).
 */
let inMatch = false;
export const needSignIn = (on: boolean) => {
  inMatch = on;
};
const asPlayer: typeof fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (inMatch && url.includes('/rest/v1/') && new Headers(init?.headers).get('authorization') === `Bearer ${anonKey}`) {
    return Promise.reject(new Error('Not signed in just now'));
  }
  return fetch(input, init);
};

// realtime.worker: the Realtime socket's heartbeat runs in a Web Worker.
// Browsers throttle a background tab's timers (to once a minute or worse),
// which starves the heartbeat — the server then drops the socket, and an
// online match quietly stops hearing the opponent while the player is in
// another tab. Worker timers aren't throttled that way.
// reconnectAfterMs: not everyone at the same moment after an outage.
export const supabase = isSupabaseConfigured ? createClient(url!, anonKey!, { realtime: { worker: true, reconnectAfterMs: (tries: number) => Math.min(1000 * 2 ** (tries - 1), 15_000) * (0.5 + Math.random()) }, global: { fetch: asPlayer } }) : null;
