import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { shell } from 'electron';

import { secure } from './secure';

/**
 * Google Calendar on this computer, read-only. You connect in your browser with Google's own
 * sign-in for desktop apps (a page on your own computer receives the answer, with PKCE), and the
 * refresh token is kept encrypted in the OS key store next to your Tentey session. Events are read
 * straight from Google; nothing about them is sent to Tentey's servers. Only the busy times go to
 * Find a time, and only if you share them, the same as on the phone.
 *
 * Needs a Google OAuth client of the "Desktop app" type: VITE_GOOGLE_DESKTOP_CLIENT_ID (and its
 * VITE_GOOGLE_DESKTOP_CLIENT_SECRET, which Google says is not confidential for desktop apps).
 */
const CLIENT_ID = import.meta.env.VITE_GOOGLE_DESKTOP_CLIENT_ID ?? '';
const CLIENT_SECRET = import.meta.env.VITE_GOOGLE_DESKTOP_CLIENT_SECRET ?? '';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.readonly'];
const KEY = 'google-calendar';

type Saved = { email: string; refresh: string; access: string; expiresAt: number };
export type GEvent = { id: string; title: string; start: number; end: number; allDay: boolean; calendar: string; color: string | null; location: string | null; free?: boolean; people?: string[] };

export const gcalConfigured = () => !!CLIENT_ID;

const read = (): Saved | null => {
  try {
    const raw = secure.get(KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
};
const save = (s: Saved | null) => (s ? secure.set(KEY, JSON.stringify(s)) : secure.remove(KEY));

export const gcalStatus = () => ({ configured: gcalConfigured(), email: read()?.email ?? null });

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif;color:#111110}main{text-align:center;max-width:380px;padding:24px}h1{font:400 34px/1.1 Georgia,serif;margin:0 0 8px}p{margin:0;color:#62625d}</style><main><h1>${title}</h1><p>${body}</p></main>`;

let pending: Promise<string> | null = null;

/** Opens Google's sign-in in the browser and waits for the answer. Returns the connected email. */
export function gcalConnect(): Promise<string> {
  if (!CLIENT_ID) return Promise.reject(new Error('This build can’t connect Google Calendar yet.'));
  if (pending) return pending;
  pending = new Promise<string>((resolve, reject) => {
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const state = b64url(randomBytes(16));
    let redirect = '';
    const timer = setTimeout(() => finish(new Error('Google didn’t answer in time. Try again.')), 5 * 60_000);
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/google') return void res.writeHead(404).end();
      const code = url.searchParams.get('code');
      const ok = !!code && url.searchParams.get('state') === state;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(ok ? page('Back to Tentey', 'Your Google Calendar is connecting. You can close this tab.') : page('That didn’t work', 'Go back to Tentey and try again.'));
      if (!ok) return finish(new Error(url.searchParams.get('error') === 'access_denied' ? 'Google Calendar wasn’t connected.' : 'Google sign-in didn’t finish. Try again.'));
      void exchange(code!, verifier, redirect).then(
        (s) => finish(null, s.email),
        (e) => finish(e instanceof Error ? e : new Error('Couldn’t connect Google Calendar.')),
      );
    });
    function finish(err: Error | null, email?: string) {
      clearTimeout(timer);
      server.close();
      pending = null;
      if (err) reject(err);
      else resolve(email!);
    }
    server.once('error', () => finish(new Error('Couldn’t start the sign-in. Try again.')));
    server.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}/google`;
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.search = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: redirect,
        response_type: 'code',
        scope: SCOPES.join(' '),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        prompt: 'consent',
      }).toString();
      void shell.openExternal(auth.toString());
    });
  });
  return pending;
}

async function token(params: Record<string, string>) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...(CLIENT_SECRET ? { client_secret: CLIENT_SECRET } : {}), ...params }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; error?: string };
  if (!res.ok || !body.access_token) throw Object.assign(new Error('Google turned the request down.'), { code: body.error });
  return body;
}

async function exchange(code: string, verifier: string, redirect: string): Promise<Saved> {
  const t = await token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
  if (!t.refresh_token) throw new Error('Google didn’t allow offline access. Try again.');
  let email = '';
  try {
    const claims = JSON.parse(Buffer.from((t.id_token ?? '').split('.')[1] ?? '', 'base64url').toString()) as { email?: string };
    email = claims.email ?? '';
  } catch {
    /* the email is only for showing which account is connected */
  }
  const saved = { email: email || 'Google account', refresh: t.refresh_token, access: t.access_token!, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
  save(saved);
  return saved;
}

async function access(): Promise<string> {
  const s = read();
  if (!s) throw Object.assign(new Error('Google Calendar isn’t connected.'), { code: 'not_connected' });
  if (s.expiresAt - 60_000 > Date.now()) return s.access;
  try {
    const t = await token({ grant_type: 'refresh_token', refresh_token: s.refresh });
    const next = { ...s, access: t.access_token!, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
    save(next);
    return next.access;
  } catch (e) {
    if ((e as { code?: string }).code === 'invalid_grant') {
      save(null);
      throw Object.assign(new Error('Google Calendar needs connecting again.'), { code: 'not_connected' });
    }
    throw e;
  }
}

export async function gcalDisconnect(): Promise<void> {
  const s = read();
  save(null);
  if (s) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(s.refresh)}`, { method: 'POST' }).catch(() => {});
}

async function api<T>(path: string, tok: string): Promise<T> {
  const res = await fetch(`https://www.googleapis.com/calendar/v3${path}`, { headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Google Calendar returned ${res.status}`);
  return (await res.json()) as T;
}

type GCal = { id: string; summary?: string; backgroundColor?: string; selected?: boolean; accessRole?: string; primary?: boolean };
type GItem = { id: string; status?: string; summary?: string; location?: string; transparency?: string; attendees?: { email?: string; displayName?: string; self?: boolean; resource?: boolean }[]; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string } };

/** Your events between two times, from every calendar you show in Google Calendar. */
export async function gcalEvents(from: number, to: number): Promise<GEvent[]> {
  const tok = await access();
  const list = await api<{ items?: GCal[] }>('/users/me/calendarList?minAccessRole=freeBusyReader', tok);
  const cals = (list.items ?? []).filter((c) => c.selected !== false || c.primary);
  const q = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const per = await Promise.all(
    cals.map((c) =>
      api<{ items?: GItem[] }>(`/calendars/${encodeURIComponent(c.id)}/events?${q}`, tok)
        .then((r) => (r.items ?? []).map((e) => ({ e, c })))
        .catch(() => []),
    ),
  );
  const out: GEvent[] = [];
  for (const { e, c } of per.flat()) {
    if (e.status === 'cancelled' || !e.start || !e.end) continue;
    const allDay = !!e.start.date;
    const start = allDay ? new Date(`${e.start.date}T00:00:00`).getTime() : Date.parse(e.start.dateTime ?? '');
    const end = allDay ? new Date(`${e.end.date}T00:00:00`).getTime() : Date.parse(e.end.dateTime ?? '');
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    out.push({
      id: `${c.id}:${e.id}`,
      title: e.summary?.trim() || '(No title)',
      start,
      end,
      allDay,
      calendar: c.summary ?? '',
      color: c.backgroundColor ?? null,
      location: e.location ?? null,
      ...(e.transparency === 'transparent' ? { free: true } : {}),
      people: (e.attendees ?? []).filter((a) => !a.self && !a.resource).map((a) => a.displayName?.trim() || (a.email ?? '').split('@')[0] || '').filter(Boolean),
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The meeting on your calendar right now (or starting in the next 15 minutes), for the call card. */
export async function gcalNow(): Promise<GEvent | null> {
  if (!read()) return null;
  const now = Date.now();
  const all = await gcalEvents(now - 3 * 3_600_000, now + 30 * 60_000);
  const on = all.filter((e) => !e.allDay && !e.free && e.start <= now + 15 * 60_000 && e.end > now);
  on.sort((a, b) => Math.abs(a.start - now) - Math.abs(b.start - now));
  return on[0] ?? null;
}
