import { File } from 'expo-file-system';
import { z } from 'zod';

import { SECTION_ICONS, type Turn } from '@/domain/types';
import { config } from '@/lib/config';


import { accessToken } from '@/services/auth';
import { useSettings } from '@/state/settings';
import { alert } from '@/lib/dialog';

/**
 * Tentey's AI server (server/). One brain model writes everything; a speech model turns audio to
 * text. Every call throws CloudError so callers can keep the audio and retry.
 */

export class CloudError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The server's reason, e.g. 'limit' when a free account has used this month's allowance. */
    readonly code?: string,
  ) {
    super(message);
  }
}

export const cloudAvailable = () => Boolean(config.apiUrl);

function base(): string {
  if (!config.apiUrl) throw new CloudError(0, 'This build has no AI server');
  return config.apiUrl;
}

async function auth(): Promise<Record<string, string>> {
  const token = await accessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** What leaves the phone for the AI, in the words the consent screen and Settings use. */
export const AI_DISCLOSURE =
  'Tentey sends your recordings, notes and the team messages you call an agent into to xAI, our AI provider, to transcribe them and write notes, answers and replies. xAI doesn’t train on them. Audio is deleted once it’s transcribed.';

let asking: Promise<boolean> | null = null;
/** Said "Not now" since the app opened: don't ask again until next time (retries would nag). */
let declined = false;
/** Asks once, the first time something would go to the AI, if they haven't agreed yet. */
export function aiAllowed(): Promise<boolean> {
  if (useSettings.getState().aiConsent) return Promise.resolve(true);
  if (declined) return Promise.resolve(false);
  asking ??= new Promise<boolean>((resolve) =>
    alert('Use Tentey’s AI?', AI_DISCLOSURE, [
      { text: 'Not now', style: 'cancel', onPress: () => ((declined = true), resolve(false)) },
      { text: 'Allow', onPress: () => (useSettings.getState().set({ aiConsent: true }), resolve(true)) },
    ]),
  ).finally(() => (asking = null));
  return asking;
}

async function requireAi(): Promise<void> {
  if (!(await aiAllowed())) throw new CloudError(0, 'AI is off. Turn it on in Settings, under Privacy.', 'no_consent');
}

async function postJson<T>(path: string, body: unknown, timeoutMs: number): Promise<T> {
  // Everything here goes to the AI except team push notifications.
  if (path !== '/api/notify') await requireAi();
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await auth()) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if (e instanceof CloudError) throw e;
    // Our own time limit, not the network: it was reached but took too long.
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new CloudError(504, `${path} took too long`);
    throw new CloudError(0, 'Could not reach the server');
  }
  if (!res.ok) {
    const why = (await res.json().catch(() => null)) as { code?: string } | null;
    throw new CloudError(res.status, `${path} returned ${res.status}`, why?.code);
  }
  return (await res.json().catch(() => null)) as T;
}

/** The server may wrap its answer ({ notes: … }); accept either. */
const unwrap = (body: unknown, key: string): unknown =>
  body && typeof body === 'object' && key in (body as Record<string, unknown>) ? (body as Record<string, unknown>)[key] : body;

const Turns = z.array(z.object({ speaker: z.number(), text: z.string() }));

/** A few minutes of audio -> its text ("" when nobody spoke) and who spoke when. */
export async function transcribe(uri: string, hint: string[] = []): Promise<{ text: string; turns: Turn[] }> {
  const words = hint
    .map((t) => t.replace(/,/g, ' ').trim())
    .filter((t) => t.length > 1 && t.length <= 50)
    .join(', ')
    .slice(0, 1800);
  let audio: ArrayBuffer;
  try {
    audio = await new File(uri).arrayBuffer();
  } catch {
    throw new CloudError(0, 'Could not read the recording', 'file');
  }
  if (!audio.byteLength) return { text: '', turns: [] };
  await requireAi();
  let res: Response;
  try {
    res = await fetch(`${base()}/api/transcribe`, {
      method: 'POST',
      headers: { ...(await auth()), 'Content-Type': 'audio/m4a', 'X-Mode': 'meeting', ...(words ? { 'X-Hint': encodeURIComponent(words) } : {}) },
      body: audio,
      // Three minutes of audio up a slow connection, then the speech model: give it time.
      signal: AbortSignal.timeout(90_000),
    });
  } catch (e) {
    if (e instanceof CloudError) throw e;
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new CloudError(504, 'Transcribe took too long');
    throw new CloudError(0, 'Could not reach the server');
  }
  if (!res.ok) {
    const why = (await res.json().catch(() => null)) as { code?: string } | null;
    throw new CloudError(res.status, `Transcribe returned ${res.status}`, why?.code);
  }
  const body = (await res.json().catch(() => null)) as { text?: unknown; turns?: unknown } | null;
  // A reply we can't read is a failure (the audio is kept to try again), never silence: silence
  // would throw the recording away.
  if (!body || typeof body.text !== 'string') throw new CloudError(502, 'Transcribe sent back something unreadable');
  const turns = Turns.safeParse(body?.turns);
  return {
    text: typeof body?.text === 'string' ? body.text.trim() : '',
    turns: turns.success ? turns.data.map((t) => ({ speaker: Math.round(t.speaker), text: t.text.trim() })).filter((t) => t.text) : [],
  };
}

export const NotesOut = z.object({
  title: z.string(),
  kind: z.enum(['meeting', 'class', 'convo', 'thought', 'call', 'other']).catch('other'),
  summary: z.string().default(''),
  sections: z.array(z.object({ heading: z.string().default(''), icon: z.enum(SECTION_ICONS).catch('topic').default('topic'), bullets: z.array(z.string()).default([]) })).default([]),
  todos: z.array(z.object({ text: z.string(), due: z.string().nullish() })).default([]),
  people: z.array(z.string()).default([]),
  remember: z.array(z.string()).default([]),
  followups: z.array(z.string()).default([]),
  folder: z.string().default(''),
  plans: z.array(z.object({ title: z.string(), start: z.string(), minutes: z.number().default(30) })).default([]),
  /** All-day listening only: it was background noise or TV, so there's no note to keep. Older servers leave it out. */
  nothingToSave: z.boolean().default(false),
});
export type NotesResult = z.infer<typeof NotesOut>;

export type EventIn = { ref?: string; title: string; start: string; end: string; attendees?: string[]; location?: string | null; allDay?: boolean };

export async function writeNotes(body: {
  transcript: string;
  startedAt: string;
  endedAt: string;
  timezone: string;
  events?: EventIn[];
  name?: string;
  folders?: string[];
  /** 'always': heard while listening all day, so it may be nothing worth a note. 'note': they pressed Record. */
  mode?: 'always' | 'note';
}): Promise<NotesResult> {
  const raw = await postJson<unknown>('/api/notes', body, 305_000);
  const parsed = NotesOut.safeParse(unwrap(raw, 'notes'));
  if (!parsed.success) throw new CloudError(502, 'Notes came back in the wrong shape');
  return parsed.data;
}

const DayOut = z.object({ headline: z.string(), bullets: z.array(z.string()).default([]), todos: z.array(z.string()).default([]) });

export type BriefNote = { id: string; title: string; summary: string; bullets: string[]; startedAt: string };

export async function writeDay(body: { date: string; timezone: string; notes: BriefNote[]; events: EventIn[] }) {
  const raw = await postJson<unknown>('/api/day', body, 120_000);
  const parsed = DayOut.safeParse(unwrap(raw, 'day'));
  if (!parsed.success) throw new CloudError(502, 'The recap came back in the wrong shape');
  return parsed.data;
}

const AskOut = z.object({
  answer: z.string(),
  cites: z.array(z.string()).default([]),
  events: z.array(z.object({ title: z.string(), start: z.string(), end: z.string(), location: z.string().optional() })).default([]),
  changes: z.array(z.object({ ref: z.string(), action: z.enum(['move', 'cancel']), start: z.string().optional(), end: z.string().optional() })).default([]),
  email: z.object({ to: z.string(), subject: z.string(), body: z.string() }).nullable().default(null),
  notes: z.array(z.object({ title: z.string(), blocks: z.array(z.object({ type: z.enum(['h', 'p', 'li', 'todo']), text: z.string() })) })).default([]),
  skill: z
    .object({ name: z.string(), description: z.string(), instructions: z.string(), icon: z.string(), places: z.array(z.enum(['chat', 'notes'])) })
    .nullable()
    .default(null),
});

export type AskBody = {
  question: string;
  now: string;
  timezone: string;
  canAddEvents?: boolean;
  canAct?: boolean;
  history: { role: 'user' | 'assistant'; text: string }[];
  context: { notes: BriefNote[]; events: EventIn[]; memories: string[] };
};

export async function ask(body: AskBody): Promise<z.infer<typeof AskOut>> {
  // 'iphone': Tentey then knows full docs open only in Tentey for desktop.
  const raw = await postJson<unknown>('/api/ask', { ...body, client: 'iphone' }, 125_000);
  const parsed = AskOut.safeParse(unwrap(raw, 'ask'));
  if (!parsed.success) throw new CloudError(502, 'The answer came back in the wrong shape');
  return parsed.data;
}

/** Texts a synced note's recap to your linked phone (Sendblue). */
export async function textNote(id: string): Promise<{ sent: boolean; reason?: string }> {
  const raw = await postJson<{ sent?: boolean; reason?: string }>('/api/text-note', { id }, 30_000);
  return { sent: Boolean(raw?.sent), reason: raw?.reason };
}

/** Words for the person, not the status code. */
/** A follow-up email written from a note. Sending happens on the phone (services/mail.ts). */
export async function draftEmail(body: {
  note: { title: string; summary: string; people: string[]; blocks: { type: string; text: string; done?: boolean; due?: string }[] };
  sender: string;
  instruction?: string;
}): Promise<{ subject: string; body: string }> {
  return postJson('/api/email', body, 95_000);
}

/** Which calendar a new event belongs on, chosen from what usually lives on each. */
export async function pickCalendar(req: {
  event: { title: string; notes?: string; attendees?: string[]; start: string };
  calendars: { id: string; title: string; source: string; recent: string[] }[];
}): Promise<{ calendarId: string | null; reason: string }> {
  return postJson('/api/calendar-pick', req, 20_000);
}

/** After sharing a recorded note: if a teammate shared the same meeting, Tentey posts a combined note. Best effort. */
export async function mergeIfSame(teamId: string, messageId: string): Promise<void> {
  if (!cloudAvailable()) return;
  await postJson('/api/merge', { teamId, messageId }, 110_000).catch(() => {});
}

/**
 * Calls an agent into a team channel to answer `messageId` (your own message). The agent is named
 * here, not typed into the message; it reads only that message's channel, and its reply arrives
 * through the channel's live feed.
 */
export async function callAgent(teamId: string, messageId: string, opts: { agent: string; about?: string }): Promise<void> {
  const about = opts.about?.trim();
  await postJson('/api/agent', { teamId, messageId, agent: opts.agent, timezone: timezone(), client: 'iphone', ...(about ? { about: about.slice(0, 280) } : {}) }, 305_000);
}

/** Tells Tentey's admins about a report you just filed, so it's dealt with within a day. Best effort. */
export function notifyReport(reportId: string): void {
  void postJson('/api/notify', { reportId }, 15_000).catch(() => {});
}

let features: Promise<Record<string, boolean>> | null = null;
/** Whether the server has `name` set up (e.g. 'texting'). Asked once per app run; false if unreachable. */
export function serverHas(name: string): Promise<boolean> {
  features ??= cloudAvailable()
    ? fetch(`${base()}/api/health`, { signal: AbortSignal.timeout(8_000) })
        .then((r) => r.json() as Promise<{ configured?: Record<string, boolean> }>)
        .then((b) => b.configured ?? {})
        .catch(() => ((features = null), {}))
    : Promise.resolve({});
  return features.then((f) => f[name] === true);
}

/** Tells the rest of the team about a message you just posted (a push to their phones). Best effort. */
export function notifyTeam(teamId: string, messageId: string): void {
  void postJson('/api/notify', { teamId, messageId }, 15_000).catch(() => {});
}

/**
 * Whether trying the same thing again later could work: a dropped connection, a busy or broken
 * server, a timeout. Not when it needs them (sign in, turn AI on), the day's limit, or a file the
 * server won't take.
 */
export function retryable(e: unknown): boolean {
  if (!(e instanceof CloudError)) return true;
  if (e.code === 'no_consent' || e.code === 'daily' || e.code === 'file') return false;
  if (e.status === 0 || e.status === 408 || e.status === 429) return true;
  return e.status >= 500;
}

export function explain(e: unknown): string {
  if (e instanceof CloudError && e.code === 'no_consent') return e.message;
  if (e instanceof CloudError && e.code === 'file') return 'The recording on this phone couldn’t be read, so it can’t be written up.';
  const status = e instanceof CloudError ? e.status : 0;
  if (status === 401) return 'Sign in (Settings) so Tentey can write this up.';
  if (status === 402 && e instanceof CloudError && e.code === 'limit') return 'You’ve used this month’s free allowance for this. Your audio is kept.';
  if (status === 402) return 'Tentey can’t write this up on your current plan. Your audio is kept.';
  if (status === 429 && e instanceof CloudError && e.code === 'daily') return 'You’ve reached today’s limit for this. It resets tomorrow.';
  if (status === 429) return 'Tentey is getting a lot of requests. Try again in a minute.';
  if (status === 413) return 'That part of the recording was too big to send.';
  if (status === 0) return 'Couldn’t reach Tentey’s server. Check your connection and try again.';
  if (status === 504) return 'Tentey took too long on this one. Your audio is kept; try again.';
  // Anything else the server turned down will be turned down again: no "try again".
  if (status >= 400 && status < 500 && status !== 408) return `Tentey couldn’t finish this (error ${status}).`;
  // The code tells us (and support) which step failed.
  return `Tentey couldn’t finish this (error ${status}). Your audio is kept; try again.`;
}

export const timezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** A skill's work on a note: lines to add to it, and maybe a meeting to put on the calendar. */
export type SkillResult = {
  skill: { slug: string; name: string };
  title: string;
  blocks: { type: 'h' | 'p' | 'li' | 'todo'; text: string }[];
  event: { title: string; start: string; end: string; location?: string } | null;
};

/** Uses a skill on a note (a team's own skill needs its teamId). */
export async function runSkillOnNote(skill: string, note: Parameters<typeof draftEmail>[0]['note'], teamId?: string): Promise<SkillResult> {
  return postJson<SkillResult>('/api/skill', { action: 'note', skill, note, timezone: timezone(), ...(teamId ? { teamId } : {}) }, 95_000);
}

/** "Make it clearer": tidies a skill someone typed, keeping what they meant. */
export async function polishSkill(name: string, instructions: string): Promise<{ description: string; instructions: string; icon: string }> {
  return postJson('/api/skill', { action: 'polish', name, instructions }, 45_000);
}
