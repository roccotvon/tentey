import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { app, BrowserWindow, shell } from 'electron';

import { secure } from './secure';

/**
 * Google sign-in for the features that use your own Google account on this computer: Google
 * Calendar (read-only) and Gmail (send-only, so Tentey can never read your inbox). Each feature has
 * its own grant, its own scopes and its own tokens, kept encrypted in the OS key store. Nothing
 * goes through Tentey's servers.
 *
 * Two ways to sign in, both PKCE:
 * - A "Desktop app" Google client (VITE_GOOGLE_DESKTOP_CLIENT_ID/_SECRET): the answer comes to a
 *   page on 127.0.0.1. Preferred when configured.
 * - Otherwise Tentey's iPhone client (VITE_GOOGLE_IOS_CLIENT_ID), which needs no secret: Google
 *   sends the answer to its com.googleusercontent.apps.… link, which Windows and macOS hand to
 *   this app. Installed builds only (a development build can't receive links).
 */
const DESKTOP_ID = import.meta.env.VITE_GOOGLE_DESKTOP_CLIENT_ID ?? '';
const DESKTOP_SECRET = import.meta.env.VITE_GOOGLE_DESKTOP_CLIENT_SECRET ?? '';
const IOS_ID = import.meta.env.VITE_GOOGLE_IOS_CLIENT_ID ?? '';
const IOS_SCHEME = IOS_ID ? `com.googleusercontent.apps.${IOS_ID.replace(/\.apps\.googleusercontent\.com$/, '')}` : '';

export type GrantName = 'calendar' | 'mail';
const GRANTS: Record<GrantName, { key: string; name: string; scopes: string[] }> = {
  calendar: { key: 'google-calendar', name: 'Google Calendar', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.readonly'] },
  mail: { key: 'google-mail', name: 'Gmail', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.send'] },
};

type Saved = { email: string; refresh: string; access: string; expiresAt: number; client?: 'desktop' | 'ios' };

const useLink = () => !DESKTOP_ID && !!IOS_ID && app.isPackaged;
export const googleConfigured = () => !!DESKTOP_ID || useLink();
export const googleScheme = () => (useLink() ? IOS_SCHEME : '');

const read = (g: GrantName): Saved | null => {
  try {
    const raw = secure.get(GRANTS[g].key);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
};
const save = (g: GrantName, s: Saved | null) => (s ? secure.set(GRANTS[g].key, JSON.stringify(s)) : secure.remove(GRANTS[g].key));
/** Tells every window a connection came or went, so Home, Schedule and Account all agree at once. */
const changed = () => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('google:changed');
};

export const googleEmail = (g: GrantName) => read(g)?.email ?? null;
export const googleStatus = (g: GrantName) => ({ configured: googleConfigured(), email: googleEmail(g) });

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif;color:#111110}main{text-align:center;max-width:380px;padding:24px}h1{font:400 34px/1.1 Georgia,serif;margin:0 0 8px}p{margin:0;color:#62625d}</style><main><h1>${title}</h1><p>${body}</p></main>`;

/** A sign-in waiting for its answer through the com.googleusercontent.apps link. */
let waiting: { state: string; onCode: (code: string | null, error?: string) => void } | null = null;

/** Called by the app when the system opens it with Google's link. Returns true if it was ours. */
export function handleGoogleLink(link: string): boolean {
  if (!IOS_SCHEME || !link.toLowerCase().startsWith(`${IOS_SCHEME.toLowerCase()}:`)) return false;
  try {
    const url = new URL(link);
    if (waiting && url.searchParams.get('state') === waiting.state) waiting.onCode(url.searchParams.get('code'), url.searchParams.get('error') ?? undefined);
  } catch {
    /* not a link we can read */
  }
  return true;
}

const pending: Partial<Record<GrantName, Promise<string>>> = {};

/** Opens Google's sign-in in the browser and waits for the answer. Returns the connected email. */
export function googleConnect(g: GrantName, hint?: string): Promise<string> {
  if (!googleConfigured()) return Promise.reject(new Error(`This build can’t connect ${GRANTS[g].name} yet.`));
  if (pending[g]) return pending[g]!;
  const client: 'desktop' | 'ios' = DESKTOP_ID ? 'desktop' : 'ios';
  const p = new Promise<string>((resolve, reject) => {
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const state = b64url(randomBytes(16));
    let redirect = '';
    let server: ReturnType<typeof createServer> | null = null;
    const timer = setTimeout(() => finish(new Error('Google didn’t answer in time. Try again.')), 5 * 60_000);
    function finish(err: Error | null, email?: string) {
      clearTimeout(timer);
      server?.close();
      if (waiting?.state === state) waiting = null;
      delete pending[g];
      if (err) reject(err);
      else resolve(email!);
    }
    const got = (code: string | null, error?: string) => {
      if (!code) return finish(new Error(error === 'access_denied' ? `${GRANTS[g].name} wasn’t connected.` : 'Google sign-in didn’t finish. Try again.'));
      void exchange(g, client, code, verifier, redirect).then(
        (s) => finish(null, s.email),
        (e) => finish(e instanceof Error ? e : new Error(`Couldn’t connect ${GRANTS[g].name}.`)),
      );
    };
    const open = () => {
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.search = new URLSearchParams({
        client_id: client === 'desktop' ? DESKTOP_ID : IOS_ID,
        redirect_uri: redirect,
        response_type: 'code',
        scope: GRANTS[g].scopes.join(' '),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        prompt: 'consent',
        // Opens Google on the same address they use for Tentey, when there is one.
        ...(hint && /@/.test(hint) ? { login_hint: hint } : {}),
      }).toString();
      void shell.openExternal(auth.toString());
    };
    if (client === 'ios') {
      redirect = `${IOS_SCHEME}:/oauthredirect`;
      waiting = { state, onCode: got };
      open();
      return;
    }
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/google') return void res.writeHead(404).end();
      const code = url.searchParams.get('code');
      const ok = !!code && url.searchParams.get('state') === state;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(ok ? page('Back to Tentey', `${GRANTS[g].name} is connecting. You can close this tab.`) : page('That didn’t work', 'Go back to Tentey and try again.'));
      got(ok ? code : null, url.searchParams.get('error') ?? undefined);
    });
    server.once('error', () => finish(new Error('Couldn’t start the sign-in. Try again.')));
    server.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/google`;
      open();
    });
  });
  pending[g] = p;
  return p;
}

async function token(client: 'desktop' | 'ios', params: Record<string, string>) {
  const auth = client === 'desktop' ? { client_id: DESKTOP_ID, ...(DESKTOP_SECRET ? { client_secret: DESKTOP_SECRET } : {}) } : { client_id: IOS_ID };
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...auth, ...params }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; scope?: string; error?: string };
  if (!res.ok || !body.access_token) throw Object.assign(new Error('Google turned the request down.'), { code: body.error });
  return body;
}

async function exchange(g: GrantName, client: 'desktop' | 'ios', code: string, verifier: string, redirect: string): Promise<Saved> {
  const t = await token(client, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
  if (!t.refresh_token) throw new Error('Google didn’t allow offline access. Try again.');
  // Google lets people untick a box; without the feature's own scope it can't work.
  const need = GRANTS[g].scopes.filter((s) => s.startsWith('https://'));
  const granted = new Set((t.scope ?? '').split(/\s+/));
  if (t.scope && need.some((s) => !granted.has(s))) {
    if (!shared(g)) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.refresh_token)}`, { method: 'POST' }).catch(() => {});
    throw new Error(g === 'mail' ? 'Tentey needs permission to send email. Try again and leave that box ticked.' : 'Tentey needs permission to see your calendar. Try again and leave that box ticked.');
  }
  let email = '';
  try {
    const claims = JSON.parse(Buffer.from((t.id_token ?? '').split('.')[1] ?? '', 'base64url').toString()) as { email?: string };
    email = claims.email ?? '';
  } catch {
    /* the email is only for showing which account is connected */
  }
  const saved: Saved = { email: email || 'Google account', refresh: t.refresh_token, access: t.access_token!, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000, client };
  save(g, saved);
  changed();
  return saved;
}

/** A fresh access token for the grant, refreshing it when it's about to run out. */
const refreshing: Partial<Record<GrantName, Promise<string>>> = {};

/**
 * A working access token. `fresh` asks Google for a new one even if the saved one hasn't run out,
 * for when Google turned the saved one down early. Calls at the same moment share one renewal.
 */
export async function googleAccess(g: GrantName, fresh = false): Promise<string> {
  const s = read(g);
  if (!s) throw Object.assign(new Error(`${GRANTS[g].name} isn’t connected.`), { code: 'not_connected' });
  if (!fresh && s.expiresAt - 60_000 > Date.now()) return s.access;
  return (refreshing[g] ??= renew(g, s).finally(() => delete refreshing[g]));
}

async function renew(g: GrantName, s: Saved): Promise<string> {
  try {
    const t = await token(s.client ?? 'desktop', { grant_type: 'refresh_token', refresh_token: s.refresh });
    const next = { ...s, access: t.access_token!, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
    save(g, next);
    return next.access;
  } catch (e) {
    if ((e as { code?: string }).code === 'invalid_grant' || (e as { code?: string }).code === 'unauthorized_client') {
      save(g, null);
      changed();
      throw Object.assign(new Error(`${GRANTS[g].name} needs connecting again.`), { code: 'not_connected' });
    }
    throw e;
  }
}

/** True when another of Tentey's Google connections uses this account (they share one grant with Google). */
const shared = (g: GrantName, email?: string) =>
  (Object.keys(GRANTS) as GrantName[]).some((o) => o !== g && !!read(o) && (!email || read(o)!.email === email));

export async function googleDisconnect(g: GrantName): Promise<void> {
  const s = read(g);
  save(g, null);
  changed();
  // Revoking ends every connection Tentey has to that Google account, so it waits until the last one goes.
  if (s && !shared(g, s.email)) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(s.refresh)}`, { method: 'POST' }).catch(() => {});
}
