import { useSyncExternalStore } from 'react';

/**
 * Google Calendar and Gmail on this computer, as one shared answer. Account, Home, Schedule and the
 * follow-up email all read it here, so connecting in one place shows everywhere at once. The main
 * process says when anything changes (a connect, a disconnect, a token Google stopped accepting).
 */

export type Status = { configured: boolean; email: string | null };
export type Kind = 'gcal' | 'gmail';
export type Connections = { loaded: boolean; gcal: Status; gmail: Status };

const NONE: Status = { configured: false, email: null };
let state: Connections = { loaded: false, gcal: NONE, gmail: NONE };
const subs = new Set<() => void>();
let hint = '';
let started = false;

export async function refreshConnections(): Promise<Connections> {
  const [gcal, gmail] = await Promise.all([
    window.tentey.gcal?.status().catch(() => NONE) ?? NONE,
    window.tentey.gmail?.status().catch(() => NONE) ?? NONE,
  ]);
  const same = state.loaded && state.gcal.email === gcal.email && state.gmail.email === gmail.email && state.gcal.configured === gcal.configured && state.gmail.configured === gmail.configured;
  if (!same) {
    state = { loaded: true, gcal, gmail };
    subs.forEach((f) => f());
  }
  return state;
}

function start() {
  if (started) return;
  started = true;
  void refreshConnections();
  window.tentey.onGoogleChanged?.(() => void refreshConnections());
  // A sign-in finished in the browser counts as coming back to the app.
  window.addEventListener('focus', () => void refreshConnections());
}

/** The address Google should open on, normally the one they sign in to Tentey with. */
export const setConnectHint = (email: string) => {
  hint = email;
};

export function useConnections(): Connections {
  start();
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}

export async function connectGoogle(kind: Kind) {
  const r = await window.tentey[kind].connect(hint || undefined);
  await refreshConnections();
  return r;
}

export async function disconnectGoogle(kind: Kind) {
  await window.tentey[kind].disconnect();
  await refreshConnections();
}
