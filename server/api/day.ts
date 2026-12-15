/**
 * POST /api/day: a day's notes and calendar -> the daily recap, written by Claude in Tentey's voice.
 *
 * Request (JSON): DayRequest in lib/day.ts
 *   { date: "YYYY-MM-DD", timezone, notes: [{ id, title, summary, bullets, startedAt }], events: [{ title, start, end }] }
 * Response: { headline, bullets (at most 6), todos }
 */

import { brainFailure, think } from '../lib/brain.js';
import { DAY_PROMPT, dayInput, DayDraft, DayRequest, finishDay } from '../lib/day.js';
import { guard, json, readJson } from '../lib/http.js';

export const config = { maxDuration: 60 };

const MAX_BODY = 400_000;

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 10, { free: 'day' });
  if (blocked) return blocked;

  const read = await readJson(request, MAX_BODY, DayRequest);
  if ('error' in read) return read.error;

  try {
    const day = await think({
      schema: DayDraft,
      system: DAY_PROMPT,
      messages: [{ role: 'user', content: dayInput(read.data) }],
      effort: 'low',
      maxTokens: 8_000,
      timeoutMs: 50_000,
    });
    return json(request, 200, finishDay(day));
  } catch (error) {
    const { status, body } = brainFailure(error, 'Recap');
    return json(request, status, body);
  }
}

export default { fetch: handle };
