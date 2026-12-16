import { googleAccess, googleConnect, googleDisconnect, googleStatus } from './google';

/**
 * Sending email from your own Gmail, the way the phone does: send-only, so Tentey can never read
 * your inbox. The message goes straight from this computer to Google.
 */
export const gmailStatus = () => googleStatus('mail');
export const gmailConnect = (hint?: string) => googleConnect('mail', hint);
export const gmailDisconnect = () => googleDisconnect('mail');

export type Attachment = { filename: string; mime: string; data: Buffer };
export type Email = { to: string[]; cc?: string[]; subject: string; body: string; attachments?: Attachment[] };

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
  ];
  const b64 = (b: Buffer) => b.toString('base64').replace(/(.{76})/g, '$1\r\n');
  const text = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(Buffer.from(mail.body.replace(/\r?\n/g, '\r\n'), 'utf8'))];
  const files = mail.attachments ?? [];
  if (!files.length) lines.push(...text);
  else {
    // The note, then each file, as one multipart message.
    const size = files.reduce((n, f) => n + f.data.length, 0);
    if (size > 24 * 1024 * 1024) throw new Error('Those files are too big for one email (Gmail takes up to 25 MB).');
    const cut = `tentey-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    lines.push(`Content-Type: multipart/mixed; boundary="${cut}"`, '', `--${cut}`, ...text);
    for (const f of files) {
      // A plain name every mail app reads, and the exact one (accents and all) for those that can.
      const name = clean(f.filename).replace(/["\\]/g, "'");
      const plain = name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '');
      const exact = /^[\x20-\x7e]*$/.test(name) ? '' : `; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
      lines.push(`--${cut}`, `Content-Type: ${f.mime}; name="${plain}"`, `Content-Disposition: attachment; filename="${plain}"${exact}`, 'Content-Transfer-Encoding: base64', '', b64(f.data));
    }
    lines.push(`--${cut}--`);
  }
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
