/**
 * POST /api/notes: a recording's transcript -> a short note (title, kind, summary, sections,
 * todos, people, things worth remembering, follow-ups), written by Claude in Tentey's voice.
 *
 * Long recordings: transcripts over ~125k characters are split into parts, each part is noted
 * (up to 3 at a time), and the parts are merged into one note.
 *
 * Request (JSON): NotesRequest in lib/notes.ts
 *   { transcript, startedAt, endedAt, timezone, events?: [{ title, start, end, attendees? }], name? }
 * Response: Note in lib/notes.ts
 *   { title, kind, summary, sections: [{ heading, bullets }], todos: [{ text, due? }], people, remember, followups }
 *
 * Streaming: send `Accept: text/event-stream` to watch it being written (Server-Sent Events):
 *   data: {"type":"progress","title":"...","summary":"..."}   the note so far
 *   data: {"type":"reset"}                                    it started over (a retry took over)
 *   data: {"type":"done","note":{...}}                        the finished Note, as above
 *   data: {"type":"error","status":502,"error":"...","code":"..."}   it failed after streaming began
 * A comment line every few seconds keeps the connection open while a long recording is written.
 * Errors before the stream starts (auth, 402, bad request) are plain JSON with their status.
 *
 * Nothing is stored here.
 */

import { brainFailure, partialString, think, thinkStream } from '../lib/brain.js';
import { corsHeaders, guard, json, readJson } from '../lib/http.js';
import {
  finish,
  MERGE_PROMPT,
  mergeInput,
  NoteDraft,
  NOTES_PROMPT,
  notesInput,
  NotesRequest,
  PART_PROMPT,
  partInput,
  splitTranscript,
} from '../lib/notes.js';

// A long recording can take a few model calls (parts in parallel, then a merge).
export const config = { maxDuration: 300 };

/** The transcript may be 400k characters; leave room for the rest of the body. */
const MAX_BODY = 450_000;
const CALL_TIMEOUT_MS = 150_000;

/**
 * Most conversations are short, and a quick note matters more than a long think: under about 20
 * minutes of talk the model runs at low effort (seconds, not tens of seconds). Longer recordings,
 * and the merge of a long day's parts, get medium so nothing is lost.
 */
const QUICK_CHARS = 18_000;

/** All of a note's model calls fit in this, inside the function's 300 s. */
const BUDGET_MS = 280_000;

type Watch = { onText: (soFar: string) => void; onReset: () => void };

function draft(system: string, input: string, timeoutMs = CALL_TIMEOUT_MS, watch?: Watch): Promise<NoteDraft> {
  const call = {
    schema: NoteDraft,
    system,
    messages: [{ role: 'user' as const, content: input }],
    effort: input.length < QUICK_CHARS ? ('low' as const) : ('medium' as const),
    maxTokens: 16_000,
    timeoutMs: Math.max(20_000, timeoutMs),
  };
  return watch ? thinkStream({ ...call, ...watch }) : think(call);
}

/** Runs `fn` over `items` with at most `limit` in flight, keeping order. */
async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 6, { free: 'notes' });
  if (blocked) return blocked;

  const read = await readJson(request, MAX_BODY, NotesRequest);
  if ('error' in read) return read.error;
  const req = read.data;

  if (!(request.headers.get('accept') ?? '').includes('text/event-stream')) {
    try {
      return json(request, 200, finish(await write(req)));
    } catch (error) {
      const { status, body } = brainFailure(error, 'Notes');
      return json(request, status, body);
    }
  }

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const put = (text: string) => controller.enqueue(encoder.encode(text));
      const send = (event: Record<string, unknown>) => put(`data: ${JSON.stringify(event)}\n\n`);
      const alive = setInterval(() => put(': writing\n\n'), 8_000);
      let shown = '';
      let at = 0;
      try {
        const note = await write(req, {
          onText: (soFar) => {
            const title = partialString(soFar, 'title') ?? '';
            const summary = partialString(soFar, 'summary') ?? '';
            const now = Date.now();
            // A few updates a second is plenty to watch it being written.
            if (title + summary === shown || (summary && now - at < 120)) return;
            shown = title + summary;
            at = now;
            send({ type: 'progress', title, summary });
          },
          onReset: () => {
            shown = '';
            send({ type: 'reset' });
          },
        });
        send({ type: 'done', note: finish(note) });
      } catch (error) {
        const { status, body: failure } = brainFailure(error, 'Notes');
        send({ type: 'error', status, ...failure });
      } finally {
        clearInterval(alive);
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

/** The note: one call for most recordings, parts then a merge for a long one. `watch` sees the last call being written. */
async function write(req: NotesRequest, watch?: Watch): Promise<NoteDraft> {
  const deadline = Date.now() + BUDGET_MS;
  const parts = splitTranscript(req.transcript);
  if (parts.length === 1) return draft(NOTES_PROMPT, notesInput(req), Math.min(CALL_TIMEOUT_MS * 1.5, deadline - Date.now()), watch);
  // Every part at once (a long day is a handful of parts), leaving time for the merge.
  const partial = await mapLimited(parts, 6, (part, i) => draft(PART_PROMPT, partInput(req, part, i, parts.length), Math.min(CALL_TIMEOUT_MS, deadline - Date.now() - 100_000)));
  return draft(MERGE_PROMPT, mergeInput(req, partial), deadline - Date.now(), watch);
}

export default { fetch: handle };
