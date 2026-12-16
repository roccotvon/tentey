/**
 * xAI (Grok) speech-to-text over plain REST (/v1/stt). Only transcription lives here: every text task goes to Claude via
 * lib/brain.ts.
 */

import { env } from './http.js';

const BASE = 'https://api.x.ai/v1';

export class XaiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Speech-to-text. `keyterms` are words to expect (titles already on the plan). */
export async function transcribeWithGrok(file: Blob, name: string, keyterms: string[], apiKey: string): Promise<string> {
  const form = new FormData();
  form.set('model', env('XAI_TRANSCRIBE_MODEL') ?? 'grok-voice-transcribe-2.0');
  const language = env('XAI_TRANSCRIBE_LANGUAGE');
  if (language) form.set('language', language);
  for (const term of keyterms.slice(0, 100)) form.append('keyterm', term.slice(0, 50));
  form.set('file', file, name); // xAI wants the file last

  const res = await fetch(`${BASE}/stt`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new XaiError(res.status, detail);
  }
  const body = (await res.json().catch(() => null)) as { text?: unknown } | null;
  // Unreadable is an error, not silence (silence makes the app throw the recording away).
  if (!body || typeof body.text !== 'string') throw new XaiError(502, 'Transcription came back unreadable');
  return body.text.trim();
}

/** One stretch of a conversation said by one voice. `speaker` only means something within one recording. */
export type Turn = { speaker: number; text: string };

/**
 * Words tagged with who said them -> turns: everything one voice says before another takes over
 * is one paragraph. The text is cut out of the full transcript where it can be, so it keeps the
 * transcriber's own punctuation and written numbers; if the words can't be found in it, they are
 * joined instead.
 */
export function toTurns(words: { text?: unknown; speaker?: unknown }[], full: string): Turn[] {
  const runs: { speaker: number; words: string[] }[] = [];
  for (const w of words) {
    const text = typeof w.text === 'string' ? w.text.trim() : '';
    if (!text) continue;
    const last = runs[runs.length - 1];
    const speaker = typeof w.speaker === 'number' && Number.isInteger(w.speaker) ? w.speaker : (last?.speaker ?? 0);
    if (last && last.speaker === speaker) last.words.push(text);
    else runs.push({ speaker, words: [text] });
  }
  if (!runs.length) return full ? [{ speaker: 0, text: full }] : [];

  const lower = full.toLowerCase();
  const starts: number[] = [];
  let cursor = 0;
  let aligned = full.length > 0;
  for (let r = 0; aligned && r < runs.length; r++) {
    for (const word of runs[r].words) {
      const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();
      if (!bare) continue;
      const at = lower.indexOf(bare, cursor);
      // Far from where it should be: the transcript was reworded (numbers written out), so don't trust the cut.
      if (at < 0 || at - cursor > 80) {
        aligned = false;
        break;
      }
      if (starts.length === r) starts.push(at);
      cursor = at + bare.length;
    }
    if (aligned && starts.length === r) starts.push(cursor);
  }

  const turns = runs.map((run, r) => ({
    speaker: run.speaker,
    text: aligned ? full.slice(r === 0 ? 0 : starts[r], r + 1 < runs.length ? starts[r + 1] : full.length).trim() : run.words.join(' '),
  }));
  return turns.filter((t) => t.text);
}

/**
 * Speech-to-text for a recorded conversation: who spoke when, with numbers and dates written the
 * way they're read ("$40,000", "March 3rd") and "um"s left out.
 */
export async function transcribeMeetingWithGrok(
  file: Blob,
  name: string,
  keyterms: string[],
  apiKey: string,
): Promise<{ text: string; turns: Turn[] }> {
  const form = new FormData();
  form.set('model', env('XAI_TRANSCRIBE_MODEL') ?? 'grok-voice-transcribe-2.0');
  const language = env('XAI_TRANSCRIBE_LANGUAGE');
  // xAI only formats (numbers, dates) when told the language: with no language set, any language
  // is heard as spoken and the note writer tidies numbers up. Sending format alone is a 400.
  if (language) {
    form.set('language', language);
    form.set('format', 'true');
  }
  form.set('diarize', 'true');
  for (const term of keyterms.slice(0, 100)) form.append('keyterm', term.slice(0, 50));
  form.set('file', file, name); // xAI wants the file last

  const res = await fetch(`${BASE}/stt`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(50_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new XaiError(res.status, detail);
  }
  const body = (await res.json().catch(() => null)) as { text?: unknown; words?: unknown } | null;
  if (!body || typeof body.text !== 'string') throw new XaiError(502, 'Transcription came back unreadable');
  const text = body.text.trim();
  const words = Array.isArray(body?.words) ? (body.words as { text?: unknown; speaker?: unknown }[]) : [];
  return { text, turns: toTurns(words, text) };
}
