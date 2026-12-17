/**
 * POST /api/ask: a question about the user's life -> a short answer grounded in their notes,
 * calendar and saved facts, with the ids of the notes it used.
 *
 * Request (JSON): AskRequest in lib/ask.ts
 *   { question, now, timezone, history: [{ role: 'user'|'assistant', text }] (last 12 used),
 *     context: { notes: [{ id, title, summary, bullets, startedAt }], events: [{ title, start, end, location? }], memories: [string] } }
 * Response: { answer, cites }
 *
 * Streaming: send `Accept: text/event-stream` to get Server-Sent Events instead:
 *   data: {"type":"delta","text":"..."}            more of the answer, in order (append)
 *   data: {"type":"reset"}                         start the answer over (rare: a fallback model took over)
 *   data: {"type":"done","answer":"...","cites":[...]}   the final answer: show this one
 *   data: {"type":"error","error":"...","code":"..."}    it failed after streaming began
 * Errors before the stream starts (auth, 402, bad request) are plain JSON with their status.
 */

import { AskDraft, AskRequest, askMessages, ASK_PROMPT, contextBlock, finishAnswer } from '../lib/ask.js';
import { brainFailure, brainReady, partialString, think, thinkStream } from '../lib/brain.js';
import { corsHeaders, guard, json, readJson } from '../lib/http.js';

export const config = { maxDuration: 120 };

// The app sends at most 32 note briefs and 12 turns (about 600k characters at the very most).
const MAX_BODY = 700_000;

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 20, { free: 'ask' });
  if (blocked) return blocked;

  if (!brainReady()) return json(request, 500, { error: 'Server has no text model key (XAI_API_KEY or ANTHROPIC_API_KEY)' });

  const read = await readJson(request, MAX_BODY, AskRequest);
  if ('error' in read) return read.error;
  const req = read.data;

  // The stable prompt, then their memory: two cache breakpoints, so a chat re-reads both from the cache.
  const call = { schema: AskDraft, system: [ASK_PROMPT, contextBlock(req)], messages: askMessages(req), effort: 'low' as const, quick: true, maxTokens: 8_000 };

  if (!(request.headers.get('accept') ?? '').includes('text/event-stream')) {
    try {
      return json(request, 200, finishAnswer(await think({ ...call, timeoutMs: 90_000 }), req));
    } catch (error) {
      const { status, body } = brainFailure(error, 'Ask');
      return json(request, status, body);
    }
  }

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      let sent = 0;
      try {
        const draft = await thinkStream({
          ...call,
          timeoutMs: 90_000,
          onText: (soFar) => {
            const answer = partialString(soFar, 'answer');
            if (answer === null || answer.length <= sent) return;
            send({ type: 'delta', text: answer.slice(sent) });
            sent = answer.length;
          },
          onReset: () => {
            sent = 0;
            send({ type: 'reset' });
          },
        });
        send({ type: 'done', ...finishAnswer(draft, req) });
      } catch (error) {
        const { body: failure } = brainFailure(error, 'Ask');
        send({ type: 'error', ...failure });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...corsHeaders(request),
    },
  });
}

export default { fetch: handle };
