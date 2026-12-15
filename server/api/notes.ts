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
 * Nothing is stored here.
 */

import { brainFailure, think } from '../lib/brain.js';
import { guard, json, readJson } from '../lib/http.js';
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
 * minutes of talk Opus runs at low effort (seconds, not tens of seconds). Longer recordings, and the
 * merge of a long day's parts, get medium so nothing is lost.
 */
const QUICK_CHARS = 18_000;

/** All of a note's model calls fit in this, inside the function's 300 s. */
const BUDGET_MS = 280_000;

function draft(system: string, input: string, timeoutMs = CALL_TIMEOUT_MS): Promise<NoteDraft> {
  return think({
    schema: NoteDraft,
    system,
    messages: [{ role: 'user', content: input }],
    effort: input.length < QUICK_CHARS ? 'low' : 'medium',
    maxTokens: 16_000,
    timeoutMs: Math.max(20_000, timeoutMs),
  });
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

  const deadline = Date.now() + BUDGET_MS;
  try {
    const parts = splitTranscript(req.transcript);
    let note: NoteDraft;
    if (parts.length === 1) {
      note = await draft(NOTES_PROMPT, notesInput(req), Math.min(CALL_TIMEOUT_MS * 1.5, deadline - Date.now()));
    } else {
      // Every part at once (a long day is a handful of parts), leaving time for the merge.
      const partial = await mapLimited(parts, 6, (part, i) => draft(PART_PROMPT, partInput(req, part, i, parts.length), Math.min(CALL_TIMEOUT_MS, deadline - Date.now() - 100_000)));
      note = await draft(MERGE_PROMPT, mergeInput(req, partial), deadline - Date.now());
    }
    return json(request, 200, finish(note));
  } catch (error) {
    const { status, body } = brainFailure(error, 'Notes');
    return json(request, status, body);
  }
}

export default { fetch: handle };
