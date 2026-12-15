import { AuthRequest, exchangeCodeAsync, refreshAsync, revokeAsync, type DiscoveryDocument } from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { create } from 'zustand';

import { track } from '@/lib/analytics';
import { config } from '@/lib/config';

/**
 * Sending email from the user's own Gmail or Outlook. Send-only: Tentey asks for permission to
 * send mail and nothing else, so it can never read an inbox. Sign-in runs on the phone (OAuth with
 * PKCE, no client secret), tokens stay in the iPhone keychain, and mail goes straight from the
 * phone to Google or Microsoft. Tentey's server never sees the tokens or the mail.
 */

WebBrowser.maybeCompleteAuthSession();

export type MailProvider = 'google' | 'microsoft';
type Saved = { email: string; accessToken: string; refreshToken?: string; expiresAt: number };

const PROVIDERS: Record<MailProvider, { name: string; clientId: () => string; scopes: string[]; discovery: DiscoveryDocument; redirect: () => string; extra?: Record<string, string> }> = {
  google: {
    name: 'Gmail',
    clientId: () => config.mail.googleClientId,
    // gmail.send is the narrowest Gmail scope: send only, no reading.
    scopes: ['openid', 'email', 'https://www.googleapis.com/auth/gmail.send'],
    discovery: {
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
    },
    // Google's iOS clients redirect to the reversed client id.
    redirect: () => `com.googleusercontent.apps.${config.mail.googleClientId.replace(/\.apps\.googleusercontent\.com$/, '')}:/oauthredirect`,
    extra: { access_type: 'offline', prompt: 'consent' },
  },
  microsoft: {
    name: 'Outlook',
    clientId: () => config.mail.microsoftClientId,
    // Mail.Send only; offline_access gives a refresh token so people sign in once.
    scopes: ['openid', 'email', 'offline_access', 'https://graph.microsoft.com/Mail.Send'],
    discovery: {
      authorizationEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      tokenEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    },
    redirect: () => 'tentey://oauth/microsoft',
    extra: { prompt: 'select_account' },
  },
};

export const providerName = (p: MailProvider) => PROVIDERS[p].name;
export const mailReady = (p: MailProvider) => Boolean(PROVIDERS[p].clientId());

const key = (p: MailProvider) => `tentey.mail.${p}`;

/** Which accounts are connected (addresses only; tokens stay in the keychain). */
export const useMail = create<{ accounts: Partial<Record<MailProvider, string>>; loaded: boolean }>(() => ({ accounts: {}, loaded: false }));

async function read(p: MailProvider): Promise<Saved | null> {
  const raw = await SecureStore.getItemAsync(key(p)).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Saved;
  } catch {
    return null;
  }
}

async function write(p: MailProvider, saved: Saved | null) {
  if (saved) await SecureStore.setItemAsync(key(p), JSON.stringify(saved), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  else await SecureStore.deleteItemAsync(key(p)).catch(() => {});
  useMail.setState((s) => {
    const accounts = { ...s.accounts };
    if (saved) accounts[p] = saved.email;
    else delete accounts[p];
    return { accounts };
  });
}

export async function loadMailAccounts() {
  const [g, m] = await Promise.all([read('google'), read('microsoft')]);
  useMail.setState({ loaded: true, accounts: { ...(g ? { google: g.email } : {}), ...(m ? { microsoft: m.email } : {}) } });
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

/** Signs in to Google or Microsoft and asks for permission to send mail. Returns the address, or null if they backed out. */
export async function connectMail(p: MailProvider): Promise<string | null> {
  const P = PROVIDERS[p];
  if (!P.clientId()) throw new Error(`${P.name} isn’t set up in this build yet.`);
  const request = new AuthRequest({ clientId: P.clientId(), scopes: P.scopes, redirectUri: P.redirect(), usePKCE: true, extraParams: P.extra });
  const result = await request.promptAsync(P.discovery);
  if (result.type !== 'success') {
    if (result.type === 'error') throw new Error(result.error?.message || `Couldn’t connect ${P.name}.`);
    return null;
  }
  const tokens = await exchangeCodeAsync(
    { clientId: P.clientId(), code: result.params.code, redirectUri: P.redirect(), extraParams: { code_verifier: request.codeVerifier ?? '' } },
    P.discovery,
  );
  const email = emailFrom(tokens.idToken) || P.name;
  await write(p, { email, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: Date.now() + (tokens.expiresIn ?? 3600) * 1000 });
  track('mail_connected', { provider: p });
  return email;
}

export async function disconnectMail(p: MailProvider) {
  const saved = await read(p);
  const P = PROVIDERS[p];
  if (saved?.refreshToken && P.discovery.revocationEndpoint) {
    await revokeAsync({ token: saved.refreshToken, clientId: P.clientId() }, P.discovery).catch(() => {});
  }
  await write(p, null);
}

async function token(p: MailProvider): Promise<{ token: string; email: string }> {
  const saved = await read(p);
  if (!saved) throw new Error(`Connect ${PROVIDERS[p].name} first.`);
  if (saved.expiresAt - 60_000 > Date.now()) return { token: saved.accessToken, email: saved.email };
  if (!saved.refreshToken) throw new Error(`Reconnect ${PROVIDERS[p].name} in Settings.`);
  const P = PROVIDERS[p];
  const fresh = await refreshAsync({ clientId: P.clientId(), refreshToken: saved.refreshToken, scopes: P.scopes }, P.discovery).catch(() => null);
  if (!fresh) throw new Error(`Reconnect ${P.name} in Settings.`);
  await write(p, { ...saved, accessToken: fresh.accessToken, refreshToken: fresh.refreshToken ?? saved.refreshToken, expiresAt: Date.now() + (fresh.expiresIn ?? 3600) * 1000 });
  return { token: fresh.accessToken, email: saved.email };
}

// ---------- sending ----------

/** A meeting to invite the recipients to; it goes along as a calendar invite they can accept. */
export type Invite = { title: string; start: Date; minutes: number; location?: string };
export type Email = { to: string[]; cc?: string[]; subject: string; body: string; invite?: Invite };

export const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
export const parseAddresses = (s: string) =>
  s
    .split(/[,;\s]+/)
    .map((a) => a.trim())
    .filter(Boolean);

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}
const utf8 = (s: string) => new TextEncoder().encode(s);
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${base64(utf8(s))}?=`);
const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** An iCalendar REQUEST: Gmail, Outlook and Apple Mail show it with Accept / Decline. */
export function ics(organizer: string, to: string[], inv: Invite, description: string): string {
  const end = new Date(inv.start.getTime() + inv.minutes * 60_000);
  const uid = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}@tentey.com`;
  return [
    'BEGIN:VCALENDAR',
    'PRODID:-//Tentey//Tentey//EN',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${icsTime(new Date())}`,
    `DTSTART:${icsTime(inv.start)}`,
    `DTEND:${icsTime(end)}`,
    `SUMMARY:${icsText(inv.title)}`,
    `DESCRIPTION:${icsText(description.slice(0, 2000))}`,
    ...(inv.location ? [`LOCATION:${icsText(inv.location)}`] : []),
    `ORGANIZER:mailto:${organizer}`,
    ...to.map((a) => `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${a}`),
    'STATUS:CONFIRMED',
    'SEQUENCE:0',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

const wrap76 = (b64: string) => b64.replace(/.{76}/g, '$&\r\n');

/** An RFC 5322 message for Gmail's API, with a UTF-8 body and an optional calendar invite. */
function mime(from: string, m: Email): string {
  const text = wrap76(base64(utf8(m.body.replace(/\r?\n/g, '\r\n'))));
  const head = [
    `From: ${clean(from)}`,
    `To: ${m.to.map(clean).join(', ')}`,
    ...(m.cc?.length ? [`Cc: ${m.cc.map(clean).join(', ')}`] : []),
    `Subject: ${header(clean(m.subject))}`,
    'MIME-Version: 1.0',
  ];
  if (!m.invite) return [...head, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', text].join('\r\n');
  const cal = wrap76(base64(utf8(ics(from, [...m.to, ...(m.cc ?? [])], m.invite, m.body))));
  const b = `tentey-${Math.random().toString(36).slice(2)}`;
  return [
    ...head,
    `Content-Type: multipart/mixed; boundary="${b}"`,
    '',
    `--${b}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    text,
    `--${b}`,
    'Content-Type: text/calendar; charset=UTF-8; method=REQUEST',
    'Content-Transfer-Encoding: base64',
    '',
    cal,
    `--${b}`,
    'Content-Type: application/ics; name="invite.ics"',
    'Content-Disposition: attachment; filename="invite.ics"',
    'Content-Transfer-Encoding: base64',
    '',
    cal,
    `--${b}--`,
  ].join('\r\n');
}

/** Sends from the connected account. Throws with a message people can act on. */
export async function sendEmail(p: MailProvider, m: Email): Promise<void> {
  const all = [...m.to, ...(m.cc ?? [])];
  if (!m.to.length) throw new Error('Add who it’s to.');
  const bad = all.find((a) => !EMAIL.test(a));
  if (bad) throw new Error(`“${bad}” isn’t an email address.`);
  const { token: t, email } = await token(p);
  let res: Response;
  if (p === 'google') {
    const raw = base64(utf8(mime(email, m))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
    });
  } else {
    const people = (list: string[]) => list.map((address) => ({ emailAddress: { address } }));
    res = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          subject: m.subject,
          body: { contentType: 'Text', content: m.body },
          toRecipients: people(m.to),
          ccRecipients: people(m.cc ?? []),
          attachments: m.invite
            ? [{ '@odata.type': '#microsoft.graph.fileAttachment', name: 'invite.ics', contentType: 'text/calendar; method=REQUEST', contentBytes: base64(utf8(ics(email, all, m.invite, m.body))) }]
            : [],
        },
        saveToSentItems: true,
      }),
    });
  }
  if (res.status === 401 || res.status === 403) throw new Error(`${PROVIDERS[p].name} said no. Reconnect it in Settings.`);
  if (!res.ok) throw new Error(`${PROVIDERS[p].name} couldn’t send it (${res.status}).`);
  track('email_sent', { provider: p, recipients: all.length, invite: Boolean(m.invite) });
}
