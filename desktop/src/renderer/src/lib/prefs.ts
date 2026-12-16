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
  return next;
}
