/**
 * POST /api/email: a note -> a follow-up email draft ({ subject, body }). Drafting only: the app
 * sends it from the user's own Gmail or Outlook, so this server never holds mail tokens.
 */

import { brainFailure, brainReady, think } from '../lib/brain.js';
import { EmailDraft, emailInput, EMAIL_PROMPT, EmailRequest } from '../lib/email.js';
import { plain } from '../lib/style.js';
import { guard, json, readJson } from '../lib/http.js';

export const config = { maxDuration: 90 };

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 20, { free: 'ask' });
  if (blocked) return blocked;
  if (!brainReady()) return json(request, 500, { error: 'Server has no text model key (XAI_API_KEY or ANTHROPIC_API_KEY)' });

  const read = await readJson(request, 400_000, EmailRequest);
  if ('error' in read) return read.error;
  try {
    const d = await think({ schema: EmailDraft, system: EMAIL_PROMPT, messages: [{ role: 'user', content: emailInput(read.data) }], effort: 'low', maxTokens: 4_000, timeoutMs: 60_000 });
    // Plain text for an inbox, whatever the model slipped in.
    d.subject = plain(d.subject).replace(/\s+/g, ' ').slice(0, 200);
    d.body = plain(d.body);
    return json(request, 200, { subject: d.subject.trim().slice(0, 200), body: d.body.trim().slice(0, 10_000) });
  } catch (error) {
    const { status, body } = brainFailure(error, 'Email');
    return json(request, status, body);
  }
}

export default { fetch: handle };
