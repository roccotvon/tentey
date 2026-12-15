import Storage from 'expo-sqlite/kv-store';
import type { StateStorage } from 'zustand/middleware';

/**
 * Local persistence backed by Expo SQLite's key-value store. Every store in
 * the app persists through this adapter, so moving to Supabase later means
 * replacing one sync layer rather than touching screens.
 */
export const storage: StateStorage = {
  getItem: (name) => Storage.getItem(name),
  setItem: (name, value) => Storage.setItem(name, value),
  removeItem: (name) => Storage.removeItem(name),
};
