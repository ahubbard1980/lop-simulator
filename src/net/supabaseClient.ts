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

// realtime.worker: the Realtime socket's heartbeat runs in a Web Worker.
// Browsers throttle a background tab's timers (to once a minute or worse),
// which starves the heartbeat — the server then drops the socket, and an
// online match quietly stops hearing the opponent while the player is in
// another tab. Worker timers aren't throttled that way.
export const supabase = isSupabaseConfigured ? createClient(url!, anonKey!, { realtime: { worker: true } }) : null;
