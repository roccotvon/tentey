import { AuthRequest, exchangeCodeAsync, refreshAsync, revokeAsync, TokenError, type DiscoveryDocument } from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';

import { config } from '@/lib/config';

/**
 * Signing in to Google and Microsoft on the phone, shared by mail and calendars. OAuth with PKCE
 * and no client secret; tokens stay in the iPhone keychain and calls go straight from the phone to
 * Google or Microsoft. Each feature keeps its own grant (its own scopes and stored tokens), so the
 * consent screen only ever asks for what that feature needs. Plain functions and data, so a desktop
 * app can reuse them with its own storage and redirect.
 */

WebBrowser.maybeCompleteAuthSession();

export type OAuthProvider = 'google' | 'microsoft';
export type Saved = { email: string; accessToken: string; refreshToken?: string; expiresAt: number };

/** A feature's grant: who it signs in to, what it asks for, and where its tokens live. */
export type Grant = { provider: OAuthProvider; name: string; scopes: readonly string[]; storeKey: string };

export const DISCOVERY: Record<OAuthProvider, DiscoveryDocument> = {
  google: {
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
  },
  microsoft: {
    authorizationEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  },
};

export const clientId = (p: OAuthProvider) => (p === 'google' ? config.mail.googleClientId : config.mail.microsoftClientId);

/** Google's iOS clients redirect to the reversed client id; Microsoft to Tentey's own scheme. */
export const redirectUri = (p: OAuthProvider) =>
  p === 'google' ? `com.googleusercontent.apps.${config.mail.googleClientId.replace(/\.apps\.googleusercontent\.com$/, '')}:/oauthredirect` : 'tentey://oauth/microsoft';

/** offline/consent gets Google to hand back a refresh token every time; Microsoft lets them pick the account. */
const EXTRA: Record<OAuthProvider, Record<string, string>> = {
  google: { access_type: 'offline', prompt: 'consent' },
  microsoft: { prompt: 'select_account' },
};

/**
 * Whether Tentey offers to connect this provider. Google stays hidden until Google finishes
 * verifying Tentey's Gmail and Calendar access: before that, Google shows an "unverified app"
 * warning. Turn it on with EXPO_PUBLIC_GOOGLE_CONNECT=on (an `eas update` is enough). Accounts
 * already connected keep working either way.
 */
export const oauthReady = (p: OAuthProvider) => Boolean(clientId(p)) && (p !== 'google' || process.env.EXPO_PUBLIC_GOOGLE_CONNECT === 'on');

/** Raised when a grant has expired or been revoked: the caller disconnects and asks them to connect again. */
export class GrantExpired extends Error {}

/**
 * Every grant Tentey asks for, in one place so revoking one never pulls the rug from another on the
 * same account. Mail is send-only; calendars read and write events and nothing else.
 */
export const GRANTS = {
  mail: {
    google: { provider: 'google', name: 'Gmail', storeKey: 'tentey.mail.google', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.send'] },
    // offline_access gives a refresh token so people sign in once.
    microsoft: { provider: 'microsoft', name: 'Outlook', storeKey: 'tentey.mail.microsoft', scopes: ['openid', 'email', 'offline_access', 'https://graph.microsoft.com/Mail.Send'] },
  },
  calendar: {
    google: {
      provider: 'google',
      name: 'Google Calendar',
      storeKey: 'tentey.calendar.google',
      scopes: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar.events'],
    },
    microsoft: { provider: 'microsoft', name: 'Outlook Calendar', storeKey: 'tentey.calendar.microsoft', scopes: ['openid', 'email', 'offline_access', 'https://graph.microsoft.com/Calendars.ReadWrite'] },
  },
} as const satisfies Record<string, Record<OAuthProvider, Grant>>;

const grants = new Map<string, Grant>(Object.values(GRANTS).flatMap((byProvider) => Object.values(byProvider).map((g): [string, Grant] => [g.storeKey, g])));
const register = (g: Grant) => void grants.set(g.storeKey, g);

export async function readGrant(g: Grant): Promise<Saved | null> {
  register(g);
  const raw = await SecureStore.getItemAsync(g.storeKey).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Saved;
  } catch {
    return null;
  }
}

export async function writeGrant(g: Grant, saved: Saved | null): Promise<void> {
  register(g);
  if (saved) await SecureStore.setItemAsync(g.storeKey, JSON.stringify(saved), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  else await SecureStore.deleteItemAsync(g.storeKey).catch(() => {});
}

/** The address in an OpenID token (we only decode it; the provider just issued it to us over TLS). */
function emailFrom(idToken?: string): string {
  const part = idToken?.split('.')[1];
  if (!part) return '';
  try {
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='))) as Record<string, unknown>;
    return String(json.email ?? json.preferred_username ?? '');
  } catch {
    return '';
  }
}

/**
 * Signs in and asks for the grant's scopes. Saves the tokens and returns them, or null if they
 * backed out. `required` are scopes that must come back granted (Google lets people untick boxes).
 */
export async function signIn(g: Grant, required: string[] = []): Promise<Saved | null> {
  const id = clientId(g.provider);
  if (!id) throw new Error(`${g.name} isnâ€™t set up in this build yet.`);
  const discovery = DISCOVERY[g.provider];
  const request = new AuthRequest({ clientId: id, scopes: [...g.scopes], redirectUri: redirectUri(g.provider), usePKCE: true, extraParams: EXTRA[g.provider] });
  const result = await request.promptAsync(discovery);
  if (result.type !== 'success') {
    if (result.type === 'error') throw new Error(result.error?.message || `Couldnâ€™t connect ${g.name}.`);
    return null;
  }
  const tokens = await exchangeCodeAsync(
    { clientId: id, code: result.params.code, redirectUri: redirectUri(g.provider), extraParams: { code_verifier: request.codeVerifier ?? '' } },
    discovery,
  );
  if (required.length && tokens.scope) {
    const granted = new Set(tokens.scope.split(/\s+/).map((s) => s.toLowerCase()));
    if (required.some((s) => !granted.has(s.toLowerCase()))) {
      if (tokens.refreshToken && discovery.revocationEndpoint) await revokeAsync({ token: tokens.refreshToken, clientId: id }, discovery).catch(() => {});
      throw new Error(`Tentey needs every box ticked to use ${g.name}. Try again and allow access.`);
    }
  }
  const saved: Saved = {
    email: emailFrom(tokens.idToken) || g.name,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: Date.now() + (tokens.expiresIn ?? 3600) * 1000,
  };
  await writeGrant(g, saved);
  return saved;
}

/**
 * Forgets a grant. With Google, revoking a token ends every grant this app holds on that account,
 * so it only revokes when no other feature (mail or calendar) is still signed in to the same address.
 */
export async function signOut(g: Grant): Promise<void> {
  const saved = await readGrant(g);
  await writeGrant(g, null);
  const discovery = DISCOVERY[g.provider];
  if (!saved?.refreshToken || !discovery.revocationEndpoint) return;
  for (const other of grants.values()) {
    if (other.storeKey === g.storeKey || other.provider !== g.provider) continue;
    const o = await readGrant(other);
    if (o && o.email.toLowerCase() === saved.email.toLowerCase()) return;
  }
  await revokeAsync({ token: saved.refreshToken, clientId: clientId(g.provider) }, discovery).catch(() => {});
}

/**
 * A live access token, refreshed when it's within a minute of expiring. Throws GrantExpired when
 * there's nothing to refresh with or the provider refused (revoked, expired, password changed);
 * other errors (offline) pass through so the caller can try again later.
 */
export async function accessToken(g: Grant): Promise<{ token: string; email: string }> {
  const saved = await readGrant(g);
  if (!saved) throw new GrantExpired(`Connect ${g.name} first.`);
  if (saved.expiresAt - 60_000 > Date.now()) return { token: saved.accessToken, email: saved.email };
  if (!saved.refreshToken) throw new GrantExpired(`Reconnect ${g.name} in Settings.`);
  let fresh;
  try {
    fresh = await refreshAsync({ clientId: clientId(g.provider), refreshToken: saved.refreshToken, scopes: [...g.scopes] }, DISCOVERY[g.provider]);
  } catch (e) {
    if (e instanceof TokenError) throw new GrantExpired(`Reconnect ${g.name} in Settings.`);
    throw e;
  }
  await writeGrant(g, { ...saved, accessToken: fresh.accessToken, refreshToken: fresh.refreshToken ?? saved.refreshToken, expiresAt: Date.now() + (fresh.expiresIn ?? 3600) * 1000 });
  return { token: fresh.accessToken, email: saved.email };
}
