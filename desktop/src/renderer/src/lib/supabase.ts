import { createClient } from '@supabase/supabase-js';

/**
 * The same Supabase Auth as the phone app, so it's one account everywhere. The session is kept by
 * the app in the system key store (see src/main/secure.ts), never in the page's own storage.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_KEY as string | undefined;

export const isConfigured = !!url && !!key;

/**
 * Every request gives up after 20 seconds. After the computer sleeps or the network changes, a
 * request can otherwise wait forever and leave a page loading for good; this way it fails, and the
 * page can say so and try again.
 */
const patientFetch: typeof fetch = (input, init = {}) => {
  const limit = AbortSignal.timeout(20_000);
  const signal = init.signal ? AbortSignal.any([init.signal, limit]) : limit;
  return fetch(input, { ...init, signal });
};

export const supabase = createClient(url || 'https://invalid.supabase.co', key || 'missing', {
  global: { fetch: patientFetch },
  auth: {
    storage: window.tentey.secure,
    storageKey: 'tentey.session',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    // Browser sign-in returns a one-time code only this app can redeem.
    flowType: 'pkce',
  },
});

export type Provider = 'google' | 'apple' | 'azure' | 'github';
export const PROVIDER_NAME: Record<Provider, string> = { google: 'Google', apple: 'Apple', azure: 'Microsoft', github: 'GitHub' };

/**
 * Google, Microsoft or GitHub: opens the provider in your browser. When you finish there, the
 * browser hands a one-time code back to the app (see src/main/auth-callback.ts) and
 * `onBrowserSignIn` turns it into a session. Same accounts as the phone app.
 */
export async function signInWithProvider(provider: Provider): Promise<void> {
  if (!isConfigured) throw new Error('Sign-in isn’t set up in this build.');
  const redirectTo = await window.tentey.auth.redirect();
  if (!redirectTo) throw new Error('Couldn’t start sign-in. Close other copies of Tentey and try again.');
  const extra =
    provider === 'google'
      ? { queryParams: { prompt: 'select_account' } }
      : provider === 'github'
        ? { scopes: 'read:user user:email' }
        : provider === 'apple'
          ? { scopes: 'name email' }
          : { scopes: 'email', queryParams: { prompt: 'select_account' } };
  const { data, error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true, ...extra } });
  if (error || !data?.url) throw error ?? new Error('Couldn’t start sign-in.');
  await window.tentey.auth.openInBrowser(data.url);
}

/** Listens for the browser coming back; `onProblem` hears anything that went wrong. */
export function onBrowserSignIn(onProblem: (message: string) => void): () => void {
  return window.tentey.auth.onCallback(async (r) => {
    if (!r.code) return onProblem(plain(new Error(r.error)));
    const { error } = await supabase.auth.exchangeCodeForSession(r.code);
    if (error) onProblem(plain(error));
  });
}

/** Emails a six-digit sign-in code, the same email the phone app sends. New emails get an account. */
export async function sendEmailCode(email: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
  if (error) throw error;
}

export async function verifyEmailCode(email: string, token: string): Promise<void> {
  const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: token.replace(/\s+/g, ''), type: 'email' });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}

/** Plain words for whatever went wrong. */
export function plain(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  const text = e instanceof Error ? e.message : String(e ?? '');
  const m = text.toLowerCase();
  if (!m) return fallback;
  if (m.includes('rate limit') || m.includes('security purposes') || m.includes('too many')) return 'Too many tries. Wait a minute, then try again.';
  if (m.includes('code verifier') || m.includes('flow state') || m.includes('auth code')) return 'That sign-in is from an older attempt. Choose your account again.';
  if ((m.includes('expired') || m.includes('invalid')) && (m.includes('token') || m.includes('otp') || m.includes('code')))
    return 'That code didn’t work or has expired. Check it, or send a new one.';
  if (m.includes('fetch') || m.includes('network')) return 'Can’t reach Tentey. Check your connection.';
  // A sign-in method Supabase isn't fully set up for (missing or wrong secret, or switched off).
  if (m.includes('exchange external code') || m.includes('provider is not enabled') || m.includes('unsupported provider') || m.includes('missing oauth secret'))
    return 'That sign-in option isn’t working right now. Use your email instead, or another option.';
  if (m.includes('sending') && m.includes('email')) return 'Couldn’t send the code email right now. Wait a minute and try again, or sign in another way.';
  if (m.includes('email') && m.includes('invalid')) return 'That email address doesn’t look right. Check it and try again.';
  if (m.includes('cancel') || m.includes('denied')) return 'Sign-in was cancelled. Choose an account to try again.';
  return text;
}
