import type { StateStorage } from 'zustand/middleware';

/**
 * Web preview persistence. SQLite on web needs cross-origin isolation headers.
 *
 * Writes are async on purpose, like the phone's (src/lib/storage.ts): zustand's persisted setters
 * return the write, so code that only works when a setter returns nothing breaks here too, not
 * just on an iPhone.
 */
export const storage: StateStorage = {
  getItem: (name) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(name)),
  setItem: async (name, value) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem(name, value);
  },
  removeItem: (name) => {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(name);
  },
};
