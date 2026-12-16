import { googleAccess, googleConnect, googleDisconnect, googleStatus } from './google';

/**
 * Sending email from your own Gmail, the way the phone does: send-only, so Tentey can never read
 * your inbox. The message goes straight from this computer to Google.
 */
export const gmailStatus = () => googleStatus('mail');
export const gmailConnect = (hint?: string) => googleConnect('mail', hint);
export const gmailDisconnect = () => googleDisconnect('mail');

export type Email = { to: string[]; cc?: string[]; subject: string; body: string };

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

export async function gmailSend(mail: Email): Promise<void> {
  const to = mail.to.map(clean).filter((a) => EMAIL.test(a));
  const cc = (mail.cc ?? []).map(clean).filter((a) => EMAIL.test(a));
  if (!to.length) throw new Error('Add at least one email address.');
  const from = googleStatus('mail').email;
  const lines = [
    ...(from ? [`From: ${from}`] : []),
    `To: ${to.join(', ')}`,
    ...(cc.length ? [`Cc: ${cc.join(', ')}`] : []),
    `Subject: ${header(clean(mail.subject) || '(No subject)')}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(mail.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
  ];
  const raw = Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
  const tok = await googleAccess('mail');
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify({ raw }),
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Gmail needs connecting again.'), { code: 'not_connected' });
  if (!res.ok) throw new Error(`Gmail couldn’t send it (${res.status}). Try again.`);
}
