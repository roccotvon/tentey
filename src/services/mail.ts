import { create } from 'zustand';

import { track } from '@/lib/analytics';

import { accessToken, GRANTS, oauthReady, readGrant, signIn, signOut, type OAuthProvider } from './oauth';

/**
 * Sending email from the user's own Gmail or Outlook. Send-only: Tentey asks for permission to
 * send mail and nothing else, so it can never read an inbox. Sign-in runs on the phone (OAuth with
 * PKCE, no client secret, see oauth.ts), tokens stay in the iPhone keychain, and mail goes straight
 * from the phone to Google or Microsoft. Tentey's server never sees the tokens or the mail.
 */

export type MailProvider = OAuthProvider;

const GRANT = GRANTS.mail;

export const providerName = (p: MailProvider) => GRANT[p].name;
export const mailReady = (p: MailProvider) => oauthReady(p);

/** Which accounts are connected (addresses only; tokens stay in the keychain). */
export const useMail = create<{ accounts: Partial<Record<MailProvider, string>>; loaded: boolean }>(() => ({ accounts: {}, loaded: false }));

function remember(p: MailProvider, email: string | null) {
  useMail.setState((s) => {
    const accounts = { ...s.accounts };
    if (email) accounts[p] = email;
    else delete accounts[p];
    return { accounts };
  });
}

export async function loadMailAccounts() {
  const [g, m] = await Promise.all([readGrant(GRANT.google), readGrant(GRANT.microsoft)]);
  useMail.setState({ loaded: true, accounts: { ...(g ? { google: g.email } : {}), ...(m ? { microsoft: m.email } : {}) } });
}

/** Signs in to Google or Microsoft and asks for permission to send mail. Returns the address, or null if they backed out. */
export async function connectMail(p: MailProvider): Promise<string | null> {
  const saved = await signIn(GRANT[p]);
  if (!saved) return null;
  remember(p, saved.email);
  track('mail_connected', { provider: p });
  return saved.email;
}

export async function disconnectMail(p: MailProvider) {
  await signOut(GRANT[p]);
  remember(p, null);
}

const token = (p: MailProvider) => accessToken(GRANT[p]);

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
  if (res.status === 401 || res.status === 403) throw new Error(`${GRANT[p].name} said no. Reconnect it in Settings.`);
  if (!res.ok) throw new Error(`${GRANT[p].name} couldn’t send it (${res.status}).`);
  track('email_sent', { provider: p, recipients: all.length, invite: Boolean(m.invite) });
}
