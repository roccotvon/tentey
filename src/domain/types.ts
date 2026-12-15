/**
 * Tentey's data model. Everything Tentey hears becomes a Note; the lasting facts
 * pulled out of notes become Memories; Ask answers from both plus the calendar.
 */

export type NoteStatus = 'listening' | 'transcribing' | 'writing' | 'ready' | 'empty' | 'failed';

export type NoteKind = 'meeting' | 'class' | 'convo' | 'thought' | 'call' | 'other';

/** One stretch of who-said-what inside a segment. Speaker numbers restart every segment. */
export type Turn = { speaker: number; text: string };

/** A few minutes of audio. `text` is null until it's transcribed; `uri` is cleared once the note is written. */
export type Segment = { uri: string | null; text: string | null; turns?: Turn[]; at: number };

/**
 * A note's body is a list of blocks, like a notes app: headings, bullets, to-dos and plain text.
 * Tentey writes them from what it heard; you can edit any of them or write a note from scratch.
 */
export type BlockType = 'h' | 'p' | 'li' | 'todo';
/** The icon on a section heading, picked by Tentey to match what the section is about. */
export const SECTION_ICONS = ['decision', 'action', 'numbers', 'money', 'timeline', 'people', 'idea', 'question', 'risk', 'learning', 'goal', 'topic'] as const;
export type SectionIcon = (typeof SECTION_ICONS)[number];

/**
 * A note's cover: a bookcloth colour, a paper pattern, or one of your photos (kept in the app's
 * documents, so it's only on this phone; shared copies fall back to no banner for photos).
 */
export type Banner = { kind: 'tone'; id: string } | { kind: 'pattern'; id: string } | { kind: 'photo'; uri: string };

/** One line of a note. Text may carry **bold** marks around the words that matter. */
export type Block = { id: string; type: BlockType; text: string; done?: boolean; due?: string; icon?: SectionIcon };

export type Note = {
  id: string;
  status: NoteStatus;
  /** heard: Tentey wrote it from a recording. written: you typed it. */
  source: 'heard' | 'written';
  startedAt: number;
  endedAt: number;
  updatedAt: number;
  /** Seconds of kept audio. */
  seconds: number;
  title: string;
  kind: NoteKind;
  /** One line, shown on the note's card. */
  summary: string;
  blocks: Block[];
  people: string[];
  remember: string[];
  /** The calendar event this note happened during, if any. */
  eventTitle?: string;
  /** The folder Tentey filed it in (or you moved it to). */
  folder?: string;
  /** Plans made in the conversation, for the calendar. */
  plans?: Plan[];
  error?: string;
  /** After a meeting: sent once you email the follow-up, skipped if you wave the Home card away. */
  followUp?: 'sent' | 'skipped';
  /** Set once you edit the body yourself, so a rewrite never overwrites your changes. */
  edited?: boolean;
  /** The cover across the top of the note. */
  banner?: Banner;
};

export type Memory = { id: string; text: string; noteId?: string; createdAt: number; pinned?: boolean };

/** One text in the Ask thread. `noteId` is a note they shared into it. */
/** An event Ask put on their calendar; `id` is set when it was added, `calendar` names where. */
export type AddedEvent = { title: string; start: number; end: number; location?: string; id?: string | null; calendar?: string; removed?: boolean };
/** An email Tentey is sending for you from Ask: it waits a few seconds so you can cancel. */
/**
 * An email Tentey wrote for you. It waits ('proposed') until you tap Send. 'waiting' is how older
 * builds saved it; it reads as 'proposed' and never sends on its own.
 */
export type AskEmail = { to: string; subject: string; body: string; status: 'proposed' | 'waiting' | 'sending' | 'sent' | 'canceled' | 'failed'; error?: string };
/**
 * A move or cancel Tentey set up on your calendar. It happens only when you tap ('proposed' →
 * 'done' or 'failed'). Older builds saved `done` instead of a status.
 */
export type ChangedEvent = {
  title: string;
  action: 'move' | 'cancel';
  start?: number;
  end?: number;
  /** The event's id in its calendar, and for a repeating phone-calendar event, which occurrence. */
  eventId?: string;
  occurrence?: number;
  status?: 'proposed' | 'working' | 'done' | 'failed' | 'dismissed';
  error?: string;
  /** Older builds: the change was already made. */
  done?: boolean;
};
/** A skill Tentey drafted in Ask, for you to add to a team. */
export type SkillDraftOut = { name: string; description: string; instructions: string; icon: string; places: ('chat' | 'notes')[] };

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  cites?: string[];
  at: number;
  pending?: boolean;
  failed?: boolean;
  noteId?: string;
  events?: AddedEvent[];
  changed?: ChangedEvent[];
  email?: AskEmail;
  /** Notes Tentey made for you in this reply. */
  made?: { id: string; title: string }[];
  skill?: SkillDraftOut;
};

export type CalEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  location?: string | null;
  calendar: string;
  color?: string;
  source: 'device' | 'google' | 'microsoft';
  /** The event's own id in its calendar (the list id adds the start time for repeating events). */
  eventId?: string;
  calendarId?: string;
  /** Whether Tentey can change or delete it (the calendar allows it). */
  editable?: boolean;
};

/** A meeting or call agreed in a recording, that Tentey offers to put on your calendar. */
export type Plan = { id: string; title: string; start: string; minutes: number; eventId?: string };

/** The day recap Tentey writes in the evening (or on demand). */
export type DayRecap = { date: string; headline: string; bullets: string[]; todos: string[]; at: number; notes: number };
