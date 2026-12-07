import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

// Accounts/cloud sync are opt-in infrastructure, not a hard dependency — the
// Deck Builder is fully usable in guest (localStorage-only) mode. Without
// .env.local configured (see SUPABASE_SETUP.md), `supabase` stays null and
// every net/-consuming feature checks isSupabaseConfigured and no-ops rather
// than throwing, so a clone of this repo works out of the box.
export const isSupabaseConfigured = Boolean(url && anonKey);

// realtime.worker: the Realtime socket's heartbeat runs in a Web Worker.
// Browsers throttle a background tab's timers (to once a minute or worse),
// which starves the heartbeat — the server then drops the socket, and an
// online match quietly stops hearing the opponent while the player is in
// another tab. Worker timers aren't throttled that way.
export const supabase = isSupabaseConfigured ? createClient(url!, anonKey!, { realtime: { worker: true } }) : null;
