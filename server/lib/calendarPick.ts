/**
 * Which of someone's calendars a new event belongs on. People keep work, personal, a shared team
 * calendar and a client's calendar side by side; Tentey reads what usually goes where and picks.
 */

import { z } from 'zod';

export const CalendarPickRequest = z.object({
  event: z.object({
    title: z.string().trim().min(1).max(300),
    notes: z.string().max(2_000).nullish().transform((v) => v ?? undefined),
    attendees: z.array(z.string().max(160)).max(40).optional(),
    start: z.string().max(40),
  }),
  calendars: z
    .array(
      z.object({
        id: z.string().max(300),
        title: z.string().max(200),
        source: z.string().max(200),
        /** A few recent event titles from this calendar, so Tentey can see what lives where. */
        recent: z.array(z.string().max(200)).max(12).default([]),
      }),
    )
    .min(2)
    .max(40),
});
export type CalendarPickRequest = z.infer<typeof CalendarPickRequest>;

export const CalendarPick = z.object({
  calendarId: z.string().describe('the id of the calendar this event belongs on, copied exactly'),
  reason: z.string().describe('6 words max, why this one ("work meetings live here")'),
});

export const CALENDAR_PICK_PROMPT = `Pick which of the user's calendars a new event goes on. You see each calendar's name, the account it belongs to (iCloud, a Google or Outlook address, Exchange) and a few recent events on it.

Work meetings, clients, and anything with colleagues' work addresses go on the work calendar (the one whose account matches their work domain, or whose recent events are work). Family, health, social and errands go on the personal one. A team or project calendar wins when the event is clearly that team's or project's. Never pick a holiday, birthday, or subscribed calendar. When it's truly unclear, pick the calendar that most of their meetings are on.

Copy the calendarId exactly.`;

export function calendarPickInput(r: CalendarPickRequest): string {
  const e = r.event;
  return [
    `NEW EVENT: ${e.title}`,
    `When: ${e.start}`,
    e.attendees?.length ? `With: ${e.attendees.join(', ')}` : '',
    e.notes ? `Notes: ${e.notes}` : '',
    '',
    'CALENDARS:',
    ...r.calendars.map((c) => `- id=${c.id} | ${c.title} | account: ${c.source || 'unknown'}${c.recent.length ? ` | recent: ${c.recent.join('; ')}` : ''}`),
  ]
    .filter((l) => l !== '')
    .join('\n');
}
