/** The daily recap: a day's notes and calendar -> a headline, a few bullets and what's still open. */

import { z } from 'zod';

import { STYLE, tidy, tidyList } from './style.js';
import { IsoDate, localClock, TimeZone } from './time.js';

export const NoteRef = z.object({
  id: z.string().min(1).max(120),
  title: z.string().max(300),
  summary: z.string().max(2_000).default(''),
  bullets: z.array(z.string().transform((s) => s.slice(0, 500))).max(30).default([]),
  startedAt: IsoDate,
});

export type NoteRef = z.infer<typeof NoteRef>;

export const DayRequest = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD'),
  timezone: TimeZone,
  notes: z.array(NoteRef).max(200).default([]),
  events: z
    .array(z.object({ title: z.string().max(300), start: IsoDate, end: IsoDate }))
    .max(200)
    .default([]),
});

export type DayRequest = z.infer<typeof DayRequest>;

export const DayDraft = z.object({
  headline: z.string().describe('one short line that sums up the day, 12 words max ("Closed the Acme deck, two client calls, hiring plan set")'),
  bullets: z.array(z.string()).describe('up to 6 bullets, 12 words max each: what actually mattered today, in order'),
  todos: z.array(z.string()).describe('things still open from today, short, starting with a verb. Empty if none'),
});

export type Day = { headline: string; bullets: string[]; todos: string[] };

export function finishDay(d: z.infer<typeof DayDraft>): Day {
  return { headline: tidy(d.headline), bullets: tidyList(d.bullets, 6), todos: tidyList(d.todos, 10) };
}

export const DAY_PROMPT = `You're Tentey, an always-on note taker in someone's pocket. Once a day you write their recap: what their day actually was, from the notes Tentey took and their calendar. They should be able to read it in ten seconds and go "yeah, that was my day".

${STYLE}

The recap:
- headline: the vibe and the big stuff in one line.
- bullets: up to 6, the things that mattered (decisions, news, plans made, what they got done). Skip filler and anything that was just noise.
- todos: open things from today they still have to do. Plain short strings.
- Calendar events without a note may not have happened as planned: mention them only if they clearly matter, and don't claim what happened in them.
- If there's barely anything, say it was a quiet day and keep it short. Don't pad.`;

export function dayInput(req: DayRequest): string {
  const lines = [`Day: ${req.date} (${req.timezone})`, ''];
  const notes = [...req.notes].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  if (notes.length) {
    lines.push('Notes from today:');
    for (const n of notes) {
      lines.push(`- ${localClock(n.startedAt, req.timezone)}: ${n.title}${n.summary ? ` (${n.summary})` : ''}`);
      for (const b of n.bullets) lines.push(`  - ${b}`);
    }
  } else lines.push('No notes today.');
  lines.push('');
  if (req.events.length) {
    lines.push('Calendar:');
    const events = [...req.events].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    for (const e of events) lines.push(`- ${localClock(e.start, req.timezone)} to ${localClock(e.end, req.timezone)}: ${e.title}`);
  } else lines.push('Nothing on the calendar.');
  return lines.join('\n');
}
