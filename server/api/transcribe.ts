/**
 * POST /api/transcribe: a recording -> accurate text, via xAI's grok-voice-transcribe. The app's
 * client is src/services/cloud.ts. xAI is the only place a recording is sent:
 * without its key this answers 500 rather than reaching for another provider.
 *
 * Request (what the app sends): the recording itself as the body
 *   Content-Type  audio/m4a (or audio/wav, mp4, aac, mpeg, webm, ogg, flac)
 *   X-Mode        "meeting" for a stretch of a recorded conversation (voices told apart)
 *   X-Hint        optional, URL-encoded, comma-separated words to expect (names, event titles)
 * Also accepted: multipart/form-data with `file`, `prompt`, `mode` (older builds).
 * Response: { text }, plus for a meeting { turns: [{ speaker, text }] }: who spoke when
 *
 * A meeting stretch is a few minutes of several people talking, so it is transcribed with the
 * voices told apart, numbers and dates written out, and names the app expects spelled right.
 *
 * A busy (429) or failing (5xx) answer from xAI is tried once more after a short wait, when there's
 * still time for it inside maxDuration.
 *
 * The audio is forwarded and dropped: nothing is stored here.
 *
 * Server env:
 *   XAI_API_KEY               required; XAI_TRANSCRIBE_MODEL default grok-voice-transcribe-2.0
 *   (plus the shared SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY session check, see lib/http.ts)
 */

import { env, guard, json } from '../lib/http.js';
import { keyterms } from '../lib/terms.js';
import { transcribeMeetingWithGrok, transcribeWithGrok, XaiError } from '../lib/xai.js';

// A turn of talking takes a second or two; a few minutes of meeting with voices told apart takes
// longer, and a busy xAI gets one more try. The app waits 90 s.
export const config = { maxDuration: 85 };

/** Wait before the second try. */
const RETRY_WAIT_MS = 1_500;
/** Only try again if this much of the function's time is left (the meeting call can take up to 50 s). */
const RETRY_NEEDS_MS = 52_000;
const LIMIT_MS = config.maxDuration * 1000;

/** Worth one more try: xAI was busy or broke, not a problem with the recording itself. */
const transient = (error: unknown) => error instanceof XaiError && (error.status === 429 || error.status >= 500);

/** Vercel caps request bodies at 4.5 MB; 45 s of 16 kHz mono WAV is about 1.4 MB. */
const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = /^audio\/(wav|x-wav|wave|mpeg|mp3|mp4|m4a|x-m4a|aac|webm|ogg|flac)$/;

async function handle(request: Request): Promise<Response> {
  const started = Date.now();
  const meetingAsked = (request.headers.get('x-mode') ?? '').toLowerCase() === 'meeting';
  const blocked = await guard(request, 20, { free: 'transcribe' });
  if (blocked) return blocked;

  const xaiKey = env('XAI_API_KEY') ?? env('XAI_KEY');
  if (!xaiKey) return json(request, 500, { error: 'Server is missing XAI_API_KEY' });

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BYTES) return json(request, 413, { error: 'Recording too large' });

  // Two ways in: the recording itself as the body (Content-Type audio/..., words to expect in
  // X-Hint, URL-encoded), or a multipart form with `file` and `prompt` (older builds).
  const sent = (request.headers.get('content-type') ?? '').toLowerCase().split(';')[0].trim();
  let file: Blob;
  let hint = '';
  let name = 'turn.wav';
  let meeting = false;
  if (sent.startsWith('audio/')) {
    const bytes = await request.arrayBuffer().catch(() => null);
    if (!bytes || bytes.byteLength === 0) return json(request, 400, { error: 'Recording is empty' });
    file = new Blob([bytes], { type: sent });
    // The meeting recorder sends its segments this way too (X-Mode: meeting): who spoke when, and a longer hint.
    meeting = meetingAsked;
    if (/m4a|mp4|aac/.test(sent)) name = meeting ? 'meeting.m4a' : 'turn.m4a';
    try {
      hint = decodeURIComponent(request.headers.get('x-hint') ?? '').slice(0, 8000);
    } catch {}
  } else {
    // Typed structurally: the app's root tsconfig also checks this folder, and React Native's
    // FormData type has no `get`.
    let form: { get(name: string): unknown };
    try {
      form = (await request.formData()) as unknown as { get(name: string): unknown };
    } catch {
      return json(request, 400, { error: 'Body must be audio or multipart/form-data' });
    }
    const part = form.get('file');
    if (!(part instanceof Blob) || part.size === 0) return json(request, 400, { error: '`file` is required' });
    file = part;
    meeting = form.get('mode') === 'meeting' || meetingAsked;
    hint = typeof form.get('prompt') === 'string' ? String(form.get('prompt')).slice(0, 8000) : '';
    if (part instanceof File && part.name) name = part.name;
  }
  if (file.size > MAX_BYTES) return json(request, 413, { error: 'Recording too large' });
  const type = (file.type || 'audio/wav').toLowerCase();
  if (!ALLOWED_TYPES.test(type)) return json(request, 415, { error: `Unsupported audio type ${type}` });

  // Whole terms only, within what xAI takes (see lib/terms.ts).
  const expect = keyterms(hint, meeting ? 2000 : 600);
  const once = async () => (meeting ? await transcribeMeetingWithGrok(file, name, expect, xaiKey) : { text: await transcribeWithGrok(file, name, expect, xaiKey) });
  try {
    try {
      return json(request, 200, await once());
    } catch (error) {
      if (!transient(error) || LIMIT_MS - (Date.now() - started) - RETRY_WAIT_MS < RETRY_NEEDS_MS) throw error;
      console.warn(`xAI transcription ${(error as XaiError).status}, trying once more`);
      await new Promise((r) => setTimeout(r, RETRY_WAIT_MS));
      return json(request, 200, await once());
    }
  } catch (error) {
    const status = error instanceof XaiError ? error.status : 0;
    console.error(`xAI transcription ${status}: ${error instanceof Error ? error.message : ''}`);
    return json(request, status === 429 ? 429 : 502, { error: `Transcriber returned ${status || 'an error'}` });
  }
}

export default { fetch: handle };
