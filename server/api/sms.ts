/**
 * POST /api/sms?key=<SENDBLUE_WEBHOOK_TOKEN>: Sendblue's receive webhook. Text Tentey, get answers
 * from your notes.
 *
 *   "123456"           links this phone to the account that made the code (Settings > Text Tentey)
 *   anything else      answered from your synced notes, like Ask in the app
 *
 * Sendblue wants a 2xx within 45 s and retries 5xx, so this answers 200 at once and does the work
 * after (waitUntil). Inbound messages are de-duplicated on message_handle.
 */

import { waitUntil } from '@vercel/functions';

import { AskDraft, ASK_PROMPT, askMessages, contextBlock, finishAnswer, type AskRequest } from '../lib/ask.js';
import { brainReady, think } from '../lib/brain.js';
import { claimCode, dbReady, linkByPhone, recentNotes } from '../lib/db.js';
import { entitlement } from '../lib/entitlement.js';
import { freeAllowed, paidPlans } from '../lib/http.js';
import { genuine, sendblueReady, sendText, typing, type Inbound } from '../lib/sendblue.js';
import { asRef, pickNotes } from '../lib/texting.js';

export const config = { maxDuration: 120 };

const handled = new Map<string, number>();
/** The last few turns per phone, for follow-up questions. This instance's memory only. */
const threads = new Map<string, { role: 'user' | 'assistant'; text: string }[]>();

const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });

const NOT_LINKED =
  'Hi, this is Tentey. To text me about your notes, open Tentey, go to Settings > Text Tentey, and send me the 6-digit code you see there.';

async function reply(phone: string, msg: Inbound) {
  const text = (msg.content ?? '').trim();
  if (!text) return;

  const code = text.replace(/\s+/g, '').match(/^(?:link)?(\d{6})$/i)?.[1];
  if (code) {
    const userId = await claimCode(code, phone);
    await sendText(phone, userId ? 'You’re linked. Ask me anything about your notes, like “what did I miss today?” or “what did I promise Jack?”' : 'That code didn’t work or has expired. Make a new one in Settings > Text Tentey.');
    return;
  }

  const link = await linkByPhone(phone);
  if (!link) return void (await sendText(phone, NOT_LINKED));

  const paid = paidPlans() ? await entitlement(link.user_id) : 'active';
  if (paid === 'inactive' && (await freeAllowed(link.user_id, 'ask')) === false) {
    return void (await sendText(phone, 'You’ve used this month’s free texts. Get Tentey Pro in the app for unlimited.'));
  }

  await typing(phone, 'start');
  const notes = await recentNotes(link.user_id);
  const picked = pickNotes(text, notes, link.timezone);
  const history = threads.get(phone) ?? [];
  const req: AskRequest = {
    question: text.slice(0, 4000),
    now: new Date().toISOString(),
    timezone: link.timezone,
    // Texting can't reach the phone's calendar.
    canAddEvents: false,
    history: history.slice(-8),
    context: {
      notes: picked.map(asRef),
      events: [],
      memories: [...new Set(notes.flatMap((n) => n.remember ?? []))].slice(0, 40),
    },
  };
  const system = [`${ASK_PROMPT}\n\nYou're answering by text message: plain text only, no markdown, at most about 600 characters unless they ask for detail. Their calendar isn't available over text, only their notes.`, contextBlock(req)];
  try {
    const out = finishAnswer(await think({ schema: AskDraft, system, messages: askMessages(req), effort: 'low', maxTokens: 6_000, timeoutMs: 80_000 }), req);
    await sendText(phone, out.answer || 'I don’t see anything on that in your notes.');
    threads.set(phone, [...history, { role: 'user' as const, text }, { role: 'assistant' as const, text: out.answer }].slice(-12));
  } catch (e) {
    console.error('[sms] answer failed', e);
    await sendText(phone, 'Sorry, I couldn’t answer that just now. Try again in a minute.');
  } finally {
    await typing(phone, 'stop');
  }
}

async function handle(request: Request): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  if (!genuine(request)) return new Response('Forbidden', { status: 403 });
  if (!sendblueReady() || !dbReady() || !brainReady()) {
    console.error('[sms] missing SENDBLUE_*, SUPABASE_SERVICE_ROLE_KEY or a text model key');
    return ok(); // acknowledge so Sendblue doesn't retry into the same gap
  }
  const msg = (await request.json().catch(() => null)) as Inbound | null;
  if (!msg || msg.is_outbound || (msg.status && msg.status !== 'RECEIVED') || msg.group_id) return ok();
  const phone = (msg.from_number || msg.number || '').trim();
  if (!phone) return ok();
  const handle = msg.message_handle ?? '';
  if (handle) {
    if (handled.has(handle)) return ok();
    handled.set(handle, Date.now());
    if (handled.size > 5000) for (const [k, t] of handled) if (Date.now() - t > 3600_000) handled.delete(k);
  }
  waitUntil(reply(phone, msg).catch((e) => console.error('[sms] failed', e)));
  return ok();
}

export default { fetch: handle };
