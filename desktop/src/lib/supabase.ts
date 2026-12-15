import 'react-native-url-polyfill/auto';

import { createClient } from '@supabase/supabase-js';
import { secureStore } from 'tentey-native';

import { env } from '../env.generated';

export const isConfigured = !!env.supabaseUrl && !!env.supabaseKey;

/** Kept in memory only, for a build without the native store (it should never happen in an app build). */
const memory = new Map<string, string>();
const memoryStore = {
  getItem: async (k: string) => memory.get(k) ?? null,
  setItem: async (k: string, v: string) => {
    memory.set(k, v);
  },
  removeItem: async (k: string) => {
    memory.delete(k);
  },
};

export const supabase = createClient(
  env.supabaseUrl || 'https://invalid.supabase.co',
  env.supabaseKey || 'missing',
  {
    auth: {
      storage: secureStore.available ? secureStore : memoryStore,
      storageKey: 'tentey.session',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  },
);

/** Emails a one-time sign-in code, the same email the phone app sends. */
export async function sendEmailCode(email: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim().toLowerCase(),
    options: { shouldCreateUser: true },
  });
  if (error) throw error;
}

export async function verifyEmailCode(
  email: string,
  token: string,
): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: token.replace(/\s+/g, ''),
    type: 'email',
  });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}
