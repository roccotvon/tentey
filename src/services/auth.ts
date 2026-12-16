import { createClient, type Session as AuthSession, type User } from '@supabase/supabase-js';
import * as AppleAuthentication from 'expo-apple-authentication';
import { AuthRequest, exchangeCodeAsync } from 'expo-auth-session';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { identify, resetAnalytics, track } from '@/lib/analytics';
import { config } from '@/lib/config';
import { sessionStorage } from '@/lib/secureSession';
import { useSettings } from '@/state/settings';

/**
 * Accounts (Supabase). An account is required: the AI server only writes notes for a signed-in
 * member. Apple, Google and GitHub (system auth sheet, PKCE) and a 6-digit email code.
 */

export const supabase = createClient(config.supabaseUrl || 'https://invalid.supabase.co', config.supabaseKey || 'missing', {
  auth: {
    // Tokens live in the Keychain, not in plain app storage.
    storage: sessionStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});

export function useAuth() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return { session, user: session?.user ?? null, loading };
}

/** A fresh access token for the AI server, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  if (!s) return null;
  // Refresh a token that's about to lapse (a long note can be written minutes after it was read).
  if (s.expires_at && s.expires_at * 1000 - Date.now() < 60_000) {
    const r = await supabase.auth.refreshSession().catch(() => null);
    return r?.data.session?.access_token ?? s.access_token;
  }
  return s.access_token;
}

export async function appleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

export async function signInWithApple(): Promise<User | null> {
  const rawNonce = Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
    nonce: hashedNonce,
  });
  if (!credential.identityToken) throw new Error('Apple did not return an identity token.');
  const { data, error } = await supabase.auth.signInWithIdToken({ provider: 'apple', token: credential.identityToken, nonce: rawNonce });
  if (error) throw error;
  const given = credential.fullName?.givenName ?? null;
  if (data.user && given) {
    const family = credential.fullName?.familyName ?? null;
    supabase.auth.updateUser({ data: { given_name: given, full_name: [given, family].filter(Boolean).join(' ') } }).catch(() => {});
  }
  if (data.user) await afterSignIn(data.user, given);
  return data.user;
}

/** Google or GitHub through Supabase: the system's secure sign-in sheet, then a PKCE code exchange. */
async function signInWithOAuth(provider: 'google' | 'github'): Promise<User | null> {
  const label = provider === 'google' ? 'Google' : 'GitHub';
  const redirectTo = Linking.createURL('auth-callback');
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      ...(provider === 'google' ? { queryParams: { prompt: 'select_account' } } : { scopes: 'read:user user:email' }),
    },
  });
  if (error) throw error;
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') throw Object.assign(new Error('cancelled'), { code: 'ERR_REQUEST_CANCELED' });
  const url = new URL(result.url);
  const oauthError = url.searchParams.get('error_description');
  if (oauthError) throw new Error(oauthError);
  const code = url.searchParams.get('code');
  if (!code) throw new Error(`${label} did not return a sign-in code.`);
  const ex = await supabase.auth.exchangeCodeForSession(code);
  if (ex.error) throw ex.error;
  if (ex.data.user) await afterSignIn(ex.data.user);
  return ex.data.user;
}

/**
 * Google on iPhone: the app's own iOS OAuth client (PKCE, no client secret), then Supabase checks
 * Google's ID token. The nonce Google signs is the SHA-256 of one only this request knows.
 * Web and other platforms fall back to Supabase's hosted OAuth.
 */
async function signInWithGoogleNative(): Promise<User | null> {
  const clientId = config.mail.googleClientId;
  if (Platform.OS !== 'ios' || !clientId) return signInWithOAuth('google');
  const discovery = { authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', tokenEndpoint: 'https://oauth2.googleapis.com/token' };
  const redirectUri = `com.googleusercontent.apps.${clientId.replace(/\.apps\.googleusercontent\.com$/, '')}:/oauthredirect`;
  const rawNonce = Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  const request = new AuthRequest({
    clientId,
    redirectUri,
    scopes: ['openid', 'email', 'profile'],
    usePKCE: true,
    extraParams: { nonce: hashedNonce, prompt: 'select_account' },
  });
  const result = await request.promptAsync(discovery);
  if (result.type !== 'success') {
    if (result.type === 'error') throw new Error(result.error?.message || 'Google sign-in failed. Try again.');
    throw Object.assign(new Error('cancelled'), { code: 'ERR_REQUEST_CANCELED' });
  }
  const tokens = await exchangeCodeAsync(
    { clientId, code: result.params.code, redirectUri, extraParams: { code_verifier: request.codeVerifier ?? '' } },
    discovery,
  );
  if (!tokens.idToken) throw new Error('Google did not return an ID token.');
  const { data, error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: tokens.idToken, nonce: rawNonce });
  if (error) throw error;
  if (data.user) await afterSignIn(data.user);
  return data.user;
}

export const signInWithGoogle = signInWithGoogleNative;
export const signInWithGitHub = () => signInWithOAuth('github');

export async function sendEmailCode(email: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
  if (error) throw error;
}

export async function verifyEmailCode(email: string, token: string): Promise<User | null> {
  const { data, error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'email' });
  if (error) throw error;
  if (data.user) await afterSignIn(data.user);
  return data.user;
}

async function afterSignIn(user: User, nameHint?: string | null) {
  const meta = user.user_metadata ?? {};
  const fromMeta =
    (typeof meta.given_name === 'string' && meta.given_name) ||
    (typeof meta.full_name === 'string' && meta.full_name.split(' ')[0]) ||
    (typeof meta.name === 'string' && meta.name.split(' ')[0]) ||
    (typeof meta.user_name === 'string' && meta.user_name) ||
    null;
  const settings = useSettings.getState();
  if (!settings.name.trim()) {
    const name = nameHint || fromMeta;
    if (name) settings.set({ name });
  }
  const provider = typeof user.app_metadata?.provider === 'string' ? user.app_metadata.provider : 'email';
  identify(user.id, { sign_in_method: provider });
  track('account_signed_in', { method: provider });
}

export async function signOut() {
  // Before the session goes: the delete runs as this user.
  await import('@/services/push').then((m) => m.unregisterPush()).catch(() => {});
  // If the server can't be reached the session would stay on the phone, so clear it here anyway.
  const { error } = await supabase.auth.signOut().catch((e: unknown) => ({ error: e }));
  if (error) await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  resetAnalytics();
}

/** Deletes the account and all cloud data (Guideline 5.1.1(v)). */
export async function deleteAccount(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('You are not signed in.');
  const { error } = await supabase.functions.invoke('delete-account', { method: 'POST' });
  if (error) {
    let message = 'Account deletion failed. Check your connection and try again.';
    try {
      const body = await (error as { context?: Response }).context?.json();
      if (typeof body?.error === 'string') message = body.error;
    } catch {}
    throw new Error(message);
  }
  track('account_deleted');
  // The account is gone, so there's nothing to revoke on the server: just forget it on this phone.
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  resetAnalytics();
}
