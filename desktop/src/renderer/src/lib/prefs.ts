import { useSyncExternalStore } from 'react';

/**
 * What this computer remembers for each person: whether they finished setup here, and their answer
 * about AI. Nothing secret, so it lives in the page's own storage, kept per user id.
 */
export type Prefs = {
  onboarded?: boolean;
  /** Their answer to "Use Tentey's AI?". Missing until they answer. */
  aiConsent?: boolean;
};

const key = (userId: string) => `tentey.prefs.${userId}`;

export function loadPrefs(userId: string): Prefs {
  try {
    return JSON.parse(localStorage.getItem(key(userId)) ?? '{}') as Prefs;
  } catch {
    return {};
  }
}

export function savePrefs(userId: string, patch: Partial<Prefs>): Prefs {
  const next = { ...loadPrefs(userId), ...patch };
  localStorage.setItem(key(userId), JSON.stringify(next));
  cache.delete(userId);
  window.dispatchEvent(new Event(EVENT));
  return next;
}

const EVENT = 'tentey:prefs';
// useSyncExternalStore needs the same object back until something changes.
const cache = new Map<string, Prefs>();
const snapshot = (userId: string) => {
  let p = cache.get(userId);
  if (!p) cache.set(userId, (p = loadPrefs(userId)));
  return p;
};

/** Their prefs, kept current: a change in Account shows in Ask and everywhere else straight away. */
export function usePrefs(userId: string): Prefs {
  return useSyncExternalStore(
    (f) => {
      window.addEventListener(EVENT, f);
      return () => window.removeEventListener(EVENT, f);
    },
    () => snapshot(userId),
  );
}
