import { ENGINE_PROTOCOL } from '../engine/protocol';
import { setReportSink } from '../report';
import { useMultiplayerStore } from './multiplayerStore';
import { useAuthStore } from './authStore';
import { supabase } from './supabaseClient';

// Keeps a record of what goes wrong in players' browsers, in the
// `client_errors` table (supabase/match-reliability.sql): otherwise the only
// way to hear of a problem is a player saying so. Signed-in players only; it
// says what broke and in which match, never who they are beyond their
// account's id. Without the table, it quietly does nothing.

/** One page is never worth more than this many. */
const MOST = 10;
let sent = 0;
const seen = new Set<string>();

function record(where: string, error: unknown) {
  if (import.meta.env.DEV || !supabase || sent >= MOST || !useAuthStore.getState().user) return;
  const message = (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 500);
  const what = `${where}|${message}`;
  if (seen.has(what)) return;
  seen.add(what);
  sent += 1;
  void supabase
    .from('client_errors')
    .insert({
      place: where.slice(0, 200),
      message,
      stack: error instanceof Error ? (error.stack ?? '').slice(0, 4000) : null,
      build: new URL(import.meta.url).pathname.slice(0, 200),
      protocol: ENGINE_PROTOCOL,
      room_id: useMultiplayerStore.getState().roomId,
      browser: navigator.userAgent.slice(0, 300),
    })
    .then(
      () => {},
      () => {},
    );
}

export function startErrorLog() {
  setReportSink(record);
  window.addEventListener('error', (e) => record('page', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => record('promise', e.reason));
}
