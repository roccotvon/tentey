/**
 * Sendblue: iMessage (falling back to SMS) for texting Tentey. Docs: https://docs.sendblue.com
 *
 * Server env:
 *   SENDBLUE_API_KEY_ID       sb-api-key-id
 *   SENDBLUE_API_SECRET_KEY   sb-api-secret-key
 *   SENDBLUE_FROM_NUMBER      your Sendblue line, E.164 (required on shared-line plans)
 *   SENDBLUE_WEBHOOK_TOKEN    a long random string; the receive webhook URL ends in ?key=<this>
 *   SENDBLUE_WEBHOOK_SECRET   optional: the secret set on the webhook in Sendblue, checked against `sb-signing-secret`
 */

import { env } from './http.js';

const API = 'https://api.sendblue.com/api';

export const sendblueReady = () => Boolean(env('SENDBLUE_API_KEY_ID') && env('SENDBLUE_API_SECRET_KEY'));

function headers(): Record<string, string> {
  return {
    'sb-api-key-id': env('SENDBLUE_API_KEY_ID') ?? '',
    'sb-api-secret-key': env('SENDBLUE_API_SECRET_KEY') ?? '',
    'Content-Type': 'application/json',
  };
}

const from = () => env('SENDBLUE_FROM_NUMBER');

/** Sends a text. Long answers are cut to stay well under Sendblue's limit. */
export async function sendText(number: string, content: string): Promise<boolean> {
  const body = { number, content: content.length > 3500 ? `${content.slice(0, 3490)}…` : content, ...(from() ? { from_number: from() } : {}) };
  try {
    const res = await fetch(`${API}/send-message`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) console.error('[sendblue] send failed', res.status, (await res.text().catch(() => '')).slice(0, 300));
    return res.ok;
  } catch (e) {
    console.error('[sendblue] send failed', e);
    return false;
  }
}

/** Shows "typing…" in iMessage while Tentey thinks. Best effort: SMS and new threads just skip it. */
export async function typing(number: string, state: 'start' | 'stop' = 'start'): Promise<void> {
  try {
    await fetch(`${API}/send-typing-indicator`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ number, state, ...(state === 'start' ? { max_duration_ms: 90_000 } : {}), ...(from() ? { from_number: from() } : {}) }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {}
}

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Whether a webhook call really is from Sendblue. The URL carries our own token (?key=), and when a
 * webhook secret is set in Sendblue it must match the `sb-signing-secret` header Sendblue sends
 * (docs.sendblue.com/security: a direct match, not an HMAC).
 */
export function genuine(request: Request): boolean {
  const token = env('SENDBLUE_WEBHOOK_TOKEN');
  if (!token) return false; // fail closed
  const key = new URL(request.url).searchParams.get('key') ?? '';
  if (!same(key, token)) return false;
  const secret = env('SENDBLUE_WEBHOOK_SECRET');
  if (!secret) return true;
  return same((request.headers.get('sb-signing-secret') ?? '').trim(), secret);
}

/** The fields of an inbound-message webhook Tentey uses. */
export type Inbound = {
  content?: string;
  from_number?: string;
  number?: string;
  is_outbound?: boolean;
  status?: string;
  message_handle?: string;
  group_id?: string;
  media_url?: string;
};
