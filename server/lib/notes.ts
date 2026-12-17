/**
 * Notes: a recorded stretch of someone's day (a meeting, a class, a chat, a call, them thinking out
 * loud) -> a short note they can skim later. Long transcripts are cut into parts, each part is
 * noted on its own, and the parts are merged.
 */

import { z } from 'zod';

import { STYLE, tidy, tidyList, words } from './style.js';
import { cleanDue, IsoDate, localClock, localDate, localTime, minutesBetween, TimeZone } from './time.js';

const CalendarEvent = z.object({
  title: z.string().max(300),
  start: IsoDate,
  end: IsoDate,
  attendees: z.array(z.string().max(160)).max(60).optional(),
});

export const NotesRequest = z.object({
  /** The recording as text, in order: "[Stretch n]" lines, then "Voice A: ..." lines. About 1,000 characters a minute. */
  transcript: z.string().trim().min(1).max(400_000),
  startedAt: IsoDate,
  endedAt: IsoDate,
  timezone: TimeZone,
  /** Calendar events around the recording; the ones overlapping it are used to name the note and the speakers. */
  events: z.array(CalendarEvent).max(100).default([]),
  /** The user's first name, so their own voice can be told apart. */
  name: z.string().trim().max(80).optional(),
  /** The folders the user files notes in, so the note can go in the right one. */
  folders: z.array(z.string().trim().min(1).max(40)).max(60).default([]),
  /** 'always': heard by all-day listening, so it may be nothing worth a note. 'note' (or left out by older apps): recorded on purpose. */
  mode: z.enum(['always', 'note']).optional(),
});

export type NotesRequest = z.infer<typeof NotesRequest>;

export const KINDS = ['meeting', 'class', 'convo', 'thought', 'call', 'other'] as const;
/** The icon on each section heading. The app draws one line icon per name. */
export const SECTION_ICONS = ['decision', 'action', 'numbers', 'money', 'timeline', 'people', 'idea', 'question', 'risk', 'learning', 'goal', 'topic'] as const;
export type SectionIcon = (typeof SECTION_ICONS)[number];

/** Bold marks must come in pairs: a stray `**` would show up literally, so an odd count drops them all. */
export function fixBold(s: string): string {
  const marks = s.match(/\*\*/g)?.length ?? 0;
  return marks % 2 ? s.replace(/\*\*/g, '') : s.replace(/\*\*\s*\*\*/g, '');
}

/** What the model writes. Limits are asked for in the descriptions and enforced in `finish`. */
export const NoteDraft = z.object({
  title: z.string().describe('7 words max, specific, sentence case, no bold ("Q3 budget review with Priya", "Lecture: cell respiration")'),
  kind: z.enum(KINDS).describe('meeting: work or group meeting. class: lecture or lesson. convo: in-person chat. thought: the user talking to themselves. call: phone or video call. other: noise, tv, music, unclear'),
  summary: z.string().describe('one or two short, plain sentences, 30 words max: what this was, what was decided, what happens next. Bold the single most important point with **double asterisks**'),
  sections: z
    .array(
      z.object({
        heading: z.string().describe('2 to 5 words naming this part, sentence case, no bold ("What Priya needs", "Revised timeline")'),
        icon: z.enum(SECTION_ICONS).describe('the icon that best fits this section: decision (what was agreed), action (next steps), numbers (figures, metrics), money (prices, budgets, deals), timeline (dates, schedules), people (who is who, hiring, roles), idea (ideas, proposals), question (open questions), risk (concerns, blockers), learning (lecture or study content), goal (targets, plans), topic (anything else)'),
        bullets: z.array(z.string()).describe('as many bullets as the length guide in the input says (2 to 4 for a short chat), 12 words max each, in the order it came up, the key words in **bold**'),
      }),
    )
    .describe('sections grouping the stuff worth remembering by topic, in the order it came up: as many as the length guide in the input says, fewer when there is less worth keeping. One section is fine for a short chat. Empty if there was nothing worth keeping'),
  todos: z
    .array(
      z.object({
        text: z.string().describe('the task, short, starting with a verb ("Send Priya the deck")'),
        due: z.string().describe('YYYY-MM-DD, or YYYY-MM-DDTHH:mm when a time was said, in the user\'s local time; "" if no day was said'),
      }),
    )
    .describe('real things the user has to do or said they would do. Only the user\'s own: what someone else agreed to do goes in a section bullet with their name ("**Priya** sends the deck Friday"). Only real ones; empty if none'),
  people: z.array(z.string()).describe('the other people in it, by first name as said, or a short role ("the landlord") when no name was said. Never the user. Empty if unclear'),
  remember: z
    .array(z.string())
    .describe('0 to 3 durable facts about the user worth keeping long term (people in their life, preferences, goals, big dates). Not one-off details of this conversation. Written as "you ..." or about named people'),
  followups: z.array(z.string()).describe('open questions or things to check on later that are not todos. Empty if none'),
  folder: z
    .string()
    .describe('where this note belongs: the best fit from the user\'s folders, exactly as written. If none fits and this clearly belongs to a recurring area (a client, a deal, a course, a team), a new 1 to 3 word folder name in Title Case. "" if unsure'),
  plans: z
    .array(
      z.object({
        title: z.string().describe('what the plan is, calendar style ("Call with Jack re: Series A")'),
        start: z.string().describe('YYYY-MM-DDTHH:mm in the user\'s local time, or YYYY-MM-DD when no time was said'),
        minutes: z.number().describe('how long, 30 if not said'),
      }),
    )
    .describe('meetings, calls or events that were agreed in this recording for a specific day ("let\'s do lunch friday at 1"). Only firm plans with a day; empty if none'),
  nothingToSave: z
    .boolean()
    .describe('true only when the input says this was heard by all-day listening and there is no real conversation in it: background TV, radio, music, noise, a pocket, or a few words of small talk. Always false when the user recorded it on purpose'),
});

export type NoteDraft = z.infer<typeof NoteDraft>;

/** The response shape. */
export type Note = {
  title: string;
  kind: (typeof KINDS)[number];
  summary: string;
  sections: { heading: string; icon: SectionIcon; bullets: string[] }[];
  todos: { text: string; due?: string }[];
  people: string[];
  remember: string[];
  followups: string[];
  folder: string;
  plans: { title: string; start: string; minutes: number }[];
  /** All-day listening only: nothing worth a note (the app drops it). Older apps ignore it. */
  nothingToSave: boolean;
};

/** Enforces the limits the schema only asks for. */
export function finish(d: NoteDraft): Note {
  const seen = new Set<string>();
  const todos: Note['todos'] = [];
  for (const t of d.todos) {
    const text = tidy(t.text);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    const due = cleanDue(t.due);
    todos.push(due ? { text, due } : { text });
    if (todos.length === 12) break;
  }
  return {
    // Empty: the app keeps the note's own title ("Recording at 3:05 PM") rather than "Untitled".
    title: words(d.title.replace(/\*\*/g, ''), 9),
    kind: d.kind,
    summary: fixBold(tidy(d.summary)),
    sections: d.sections
      // Room for a long meeting; how much a note gets is set by the length guide (see lengthGuide).
      .map((x) => ({ heading: words(x.heading.replace(/\*\*/g, ''), 8), icon: SECTION_ICONS.includes(x.icon) ? x.icon : 'topic', bullets: tidyList(x.bullets, 8).map(fixBold) }))
      .filter((x) => x.heading && x.bullets.length)
      .slice(0, 8),
    todos,
    people: tidyList(d.people, 20),
    remember: tidyList(d.remember, 5),
    followups: tidyList(d.followups, 6),
    folder: words(d.folder, 3).slice(0, 40),
    plans: d.plans
      .map((p) => ({ title: words(p.title, 12), start: cleanDue(p.start) ?? '', minutes: Math.min(600, Math.max(5, Math.round(p.minutes || 30))) }))
      .filter((p) => p.title && p.start)
      .slice(0, 5),
    nothingToSave: d.nothingToSave === true,
  };
}

const RULES = `${STYLE}

About the transcript:
- It's machine speech-to-text from a phone that was recording, with some mistakes. Fix obvious mishearings only when the meaning is clear.
- It comes in stretches of a few minutes, each under a line like "[Stretch 2]". Lines start with a voice label ("Voice A:"). Labels only tell voices apart inside one stretch: they start over each stretch, and the same person can get a different letter. Work out who's who from names said and from what they say. Never write "Voice A" or "Stretch 2" in the note.
- The person recording is the user ("you"). Write from their side: "you said you'd send the deck".
- A calendar event that overlaps the recording is probably what this was: use its title to name the note, but only when the talk fits. Its attendees are who might be there, not who spoke: name a voice only when the name is said or clearly implied, and never list an attendee who didn't speak. If the talk clearly isn't that event, ignore it.
- Write the note in the language the conversation was in.
- Only what was really said: a decision only if one was made, an owner only if one was named. Never fill a gap with a guess.
- It might not be a meeting at all: a class, a chat with a friend, a call on speaker, someone thinking out loud, a tv in the background. Call it what it was.
- If it's just noise, tv, music or small talk with nothing worth keeping, say so plainly in the summary ("Background TV, nothing to save"), use kind "other" if it was noise, and keep it to 0 or 1 sections with empty lists. If the input says it was heard by all-day listening, also set nothingToSave to true.
- Follow the length guide in the input: a short call stays tight, a long meeting gets more sections so nothing important is lost. Never pad to reach it.
- Plans and due dates: resolve "tomorrow", "friday", "end of next week" against the recording date. "" when no day was said.
- remember is for facts about the user's life that still matter in a month, not what happened today.`;

export const NOTES_PROMPT = `You're Tentey, a professional note taker that listens through someone's phone. You turn a recording of a meeting, call, class or conversation into a clean, professional journal entry they can skim in five seconds and trust completely. A whole day of recording becomes one note per conversation, each one just as clear.

${RULES}`;

export const PART_PROMPT = `You're Tentey, an always-on note taker. You're noting one part of a longer recording. Another pass will merge every part into the final note, so capture everything worth keeping from this part (sections, todos, people, facts, open questions). The title and summary can be rough.

${RULES}`;

export const MERGE_PROMPT = `You're Tentey, an always-on note taker. You're merging notes from consecutive parts of one long recording into one final note. One title and one summary for the whole thing, everyone once, as many sections as the length guide allows holding the bullets that matter most across all parts in order, every real todo once, and the questions still open at the end. Later parts can update earlier ones (a plan changed, a todo dropped, a question answered): keep the latest.

${RULES}`;

/**
 * How much note a recording earns: a quick call stays tight, a one or two hour meeting gets room.
 * Measured in talk (about 1,000 characters a minute), not clock time, so a quiet afternoon stays short.
 */
function lengthGuide(req: NotesRequest): string {
  const talk = Math.max(1, Math.round(req.transcript.length / 1000));
  const [sections, bullets] = talk < 10 ? ['1 to 2', '2 to 4'] : talk < 30 ? ['2 to 4', '2 to 5'] : talk < 75 ? ['3 to 6', '3 to 6'] : ['4 to 8', '3 to 7'];
  return `Length guide: about ${talk} minutes of talk, so the final note has ${sections} sections of ${bullets} bullets each (fewer if there's less worth keeping).`;
}

/** Events that overlap the recording (with a few minutes' slack), the most overlapping first. */
function overlapping(req: NotesRequest): NotesRequest['events'] {
  const slack = 5 * 60_000;
  const a = Date.parse(req.startedAt) - slack;
  const b = Date.parse(req.endedAt) + slack;
  const overlap = (e: NotesRequest['events'][number]) => Math.min(b, Date.parse(e.end)) - Math.max(a, Date.parse(e.start));
  return req.events.filter((e) => overlap(e) > 0).sort((x, y) => overlap(y) - overlap(x)).slice(0, 5);
}

function header(req: NotesRequest): string {
  const lines = [
    `Recorded: ${localTime(req.startedAt, req.timezone)} to ${localClock(req.endedAt, req.timezone)} (${req.timezone}), about ${minutesBetween(req.startedAt, req.endedAt)} minutes.`,
    // Their own date, not UTC's: a 7:30 PM recording in New York is still that day there.
    `Recording date for resolving due dates: ${localDate(req.startedAt, req.timezone)}.`,
  ];
  lines.push(lengthGuide(req));
  lines.push(
    req.mode === 'always'
      ? 'This was heard by all-day listening, not recorded on purpose. If there is nothing worth a note in it (background TV, radio, music, noise, a few words of small talk), set nothingToSave to true.'
      : 'The user recorded this on purpose: always write the note, and set nothingToSave to false.',
  );
  if (req.name) lines.push(`The user (the person recording) is called ${req.name}.`);
  const events = overlapping(req);
  if (events.length) {
    lines.push('Calendar events overlapping the recording:');
    for (const e of events) {
      const who = e.attendees?.length ? `; attendees: ${e.attendees.slice(0, 30).join(', ')}` : '';
      lines.push(`- "${e.title}", ${localClock(e.start, req.timezone)} to ${localClock(e.end, req.timezone)}${who}`);
    }
  } else lines.push('No calendar event overlaps the recording.');
  lines.push(req.folders.length ? `The user's folders: ${req.folders.map((f) => `"${f}"`).join(', ')}.` : 'The user has no folders yet.');
  return lines.join('\n');
}

export function notesInput(req: NotesRequest): string {
  return `${header(req)}\n\nTranscript:\n${req.transcript}`;
}

export function partInput(req: NotesRequest, part: string, index: number, total: number): string {
  return `${header(req)}\n\nThis is part ${index + 1} of ${total}.\n\nTranscript of this part:\n${part}`;
}

export function mergeInput(req: NotesRequest, parts: NoteDraft[]): string {
  const body = parts.map((p, i) => `Part ${i + 1} of ${parts.length}:\n${JSON.stringify(p)}`).join('\n\n');
  return `${header(req)}\n\n${body}`;
}

/** About 25k tokens a part: one comfortable call each, done in parallel. */
export const PART_CHARS = 100_000;

/** Splits a long transcript into parts near PART_CHARS, cutting at a stretch start or sentence end. */
export function splitTranscript(text: string, size = PART_CHARS): string[] {
  if (text.length <= size * 1.25) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > size * 1.25) {
    const window = rest.slice(0, size);
    // Best cut: where a stretch starts, so its voice labels stay together.
    const stretch = window.lastIndexOf('\n[Stretch ');
    const cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '), window.lastIndexOf('\n'));
    const at = stretch > size * 0.6 ? stretch : cut > size * 0.6 ? cut + 1 : size;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at);
  }
  if (rest.trim()) parts.push(rest.trim());
  return parts;
}
