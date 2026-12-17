/**
 * POST /api/calendar-pick: { event, calendars } -> { calendarId, reason }. The app adds the event
 * itself, on the phone, to the calendar this names; nothing is written here.
 */

import { brainFailure, brainReady, think } from '../lib/brain.js';
import { CALENDAR_PICK_PROMPT, CalendarPick, calendarPickInput, CalendarPickRequest } from '../lib/calendarPick.js';
import { guard, json, readJson } from '../lib/http.js';

export const config = { maxDuration: 30 };

async function handle(request: Request): Promise<Response> {
  const blocked = await guard(request, 30, { free: 'ask' });
  if (blocked) return blocked;
  if (!brainReady()) return json(request, 500, { error: 'Server has no text model key (XAI_API_KEY or ANTHROPIC_API_KEY)' });

  const read = await readJson(request, 60_000, CalendarPickRequest);
  if ('error' in read) return read.error;
  try {
    const d = await think({ schema: CalendarPick, system: CALENDAR_PICK_PROMPT, messages: [{ role: 'user', content: calendarPickInput(read.data) }], effort: 'low', quick: true, maxTokens: 600, timeoutMs: 20_000 });
    const known = read.data.calendars.some((c) => c.id === d.calendarId);
    return json(request, 200, known ? { calendarId: d.calendarId, reason: d.reason.slice(0, 80) } : { calendarId: null, reason: '' });
  } catch (error) {
    const { status, body } = brainFailure(error, 'Calendar');
    return json(request, status, body);
  }
}

export default { fetch: handle };
