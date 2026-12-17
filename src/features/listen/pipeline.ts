import { File } from 'expo-file-system';

import { blocksFrom } from '@/domain/blocks';
import type { Note, Segment, Turn } from '@/domain/types';
import { uid } from '@/lib/id';
import { track } from '@/lib/analytics';
import { eventsBetween } from '@/services/calendar';
import { explain, retryable, textNote, timezone, transcribe, writeNotes } from '@/services/cloud';
import { flushNow } from '@/services/sync';
import { useNotes, useSegments } from '@/state/notes';
import { useSettings } from '@/state/settings';

import { noteReady } from '@/services/notify';

/**
 * Everything Tentey hears becomes a note in four steps, each saved as it happens so nothing is lost
 * if the app closes:
 *
 *   listening     every few minutes the recorder closes a segment; it's kept on the note and sent
 *                 to be transcribed straight away, voices told apart
 *   transcribing  when the conversation ends, whatever segments are left get transcribed
 *   writing       the transcript (+ the calendar event it happened in) -> simple bullets
 *   ready         audio deleted; only text stays on the phone
 *
 * Any failure lands on `failed` with the audio kept and the reason in words. retryNote() picks up
 * where it stopped, and retryStuck() does it by itself (at launch and whenever the app comes back),
 * unless the reason is one waiting won't fix (sign in, AI off, today's limit).
 */

/** How a note was recorded: 'always' notes can be dropped as noise; a 'note' they recorded is always kept. */
export type RecordMode = 'always' | 'note';

/** Said when a recorded note came back without a single word. */
export const NO_SPEECH = 'No speech was heard. The microphone may have been in use by another app.';

const find = (id: string) => useNotes.getState().notes.find((n) => n.id === id);
const segs = (id: string) => useSegments.getState().byNote[id] ?? [];

export function discardAudio(uri: string | null | undefined) {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {}
}

/** A fresh note for a conversation Tentey has started hearing. Returns its id. */
export function startNote(): string {
  const now = Date.now();
  const id = uid('note');
  const time = new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const note: Note = {
    id,
    status: 'listening',
    source: 'heard',
    startedAt: now,
    endedAt: now,
    updatedAt: now,
    seconds: 0,
    title: `Recording at ${time}`,
    kind: 'other',
    summary: '',
    blocks: [],
    people: [],
    remember: [],
  };
  useNotes.getState().add(note);
  return id;
}

// Segments go up one at a time per note, in order, so a long conversation never bursts the rate limit.
const queues = new Map<string, Promise<void>>();
function enqueue(id: string, job: () => Promise<void>): Promise<void> {
  const next = (queues.get(id) ?? Promise.resolve()).then(job, job);
  queues.set(id, next);
  return next;
}

/** Names and words likely to be said, so the transcript spells them the way the user does. */
function hint(): string[] {
  const { name, vocabulary, folders } = useSettings.getState();
  const people = useNotes
    .getState()
    .notes.slice(0, 20)
    .flatMap((n) => n.people);
  const now = Date.now();
  const events = eventsBetween(now - 3 * 3600_000, now + 3 * 3600_000).map((e) => e.title);
  // Their own words first (most likely to be misheard), then people, meetings and client folders.
  return [...new Set([name.trim(), ...vocabulary, ...people, ...events, ...folders].filter(Boolean))].slice(0, 100);
}

/** Why a note's last segment couldn't be transcribed, so the note can say so in words. */
const transcribeErrors = new Map<string, unknown>();

async function transcribeAt(id: string, index: number): Promise<void> {
  const seg = segs(id)[index];
  if (!seg || seg.text !== null || !seg.uri) return;
  try {
    const { text, turns } = await transcribe(seg.uri, hint());
    useSegments.getState().patch(id, index, { text, turns });
  } catch (err) {
    // Left as null: finishNote() tries again, and a failed note keeps the file for a retry.
    transcribeErrors.set(id, err);
  }
}

/** The recorder closed a segment: keep it on the note and start transcribing it. */
export function addSegment(id: string, uri: string | null, seconds: number) {
  if (!uri) return;
  const index = useSegments.getState().append(id, { uri, text: null, at: Date.now() });
  useNotes.getState().update(id, { seconds, endedAt: Date.now() });
  void enqueue(id, () => transcribeAt(id, index));
}

/** Whether the last `n` segments are all back and all empty (the room went quiet in words). */
export function trailingWordless(id: string): { empty: number; total: number; pending: boolean } {
  const list = segs(id);
  let empty = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const t = list[i].text;
    if (t === null) return { empty, total: list.length, pending: true };
    if (t.trim()) break;
    empty += 1;
  }
  return { empty, total: list.length, pending: false };
}

const running = new Set<string>();
export const isFinishing = (id: string) => running.has(id);
/** Notes whose last failure waiting won't fix (sign in, AI off, today's limit): not retried by themselves this run. */
const permanent = new Set<string>();

/** The note failed: say why in words, and remember whether trying again later could help. */
function fail(id: string, err: unknown, lead = '') {
  if (retryable(err)) permanent.delete(id);
  else permanent.add(id);
  useNotes.getState().update(id, { status: 'failed', error: lead + explain(err) });
}

/**
 * The conversation is over (or Try again): transcribe what's left, then write the bullets.
 * `mode` is how it was recorded, when known: all-day notes with nothing in them are dropped.
 */
export async function finishNote(id: string, seconds?: number, mode?: RecordMode): Promise<void> {
  if (running.has(id)) return;
  running.add(id);
  const notes = useNotes.getState();
  try {
    notes.update(id, { status: 'transcribing', error: undefined, ...(seconds !== undefined ? { seconds } : {}) });
    await enqueue(id, async () => {});
    const pending = segs(id)
      .map((s, i) => (s.text === null ? i : -1))
      .filter((i) => i >= 0);
    for (const i of pending) await transcribeAt(id, i);

    if (segs(id).some((s) => s.text === null)) {
      fail(id, transcribeErrors.get(id), 'Part of it couldn’t be transcribed. ');
      return;
    }
    transcribeErrors.delete(id);

    const script = transcriptScript(segs(id));
    const note = find(id);
    if (!note) return;
    if (!script.trim()) {
      // All day, no words at all (TV hum, a pocket, wind): there was never a conversation to keep.
      if (mode === 'always') {
        deleteNote(id);
        return;
      }
      // Something they recorded stays, saying what happened, rather than vanishing after a meeting.
      notes.update(id, { status: 'empty', summary: NO_SPEECH, error: undefined, updatedAt: Date.now() });
      permanent.delete(id);
      cleanup(id);
      return;
    }

    notes.update(id, { status: 'writing' });
    const events = eventsBetween(note.startedAt, note.endedAt);
    const out = await writeNotes({
      transcript: script,
      startedAt: new Date(note.startedAt).toISOString(),
      endedAt: new Date(note.endedAt).toISOString(),
      timezone: timezone(),
      name: useSettings.getState().name || undefined,
      folders: useSettings.getState().folders,
      events: events.map((e) => ({ title: e.title, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString(), location: e.location })),
      mode,
    });
    // Heard all day and it was only the TV or noise: no note, rather than a junk one.
    if (mode === 'always' && out.nothingToSave) {
      deleteNote(id);
      return;
    }
    permanent.delete(id);
    const tidy = (l: string[]) => l.map((s) => s.trim()).filter(Boolean);
    const remember = tidy(out.remember).slice(0, 5);
    // The note as it is now: writing takes a while, and they may have typed, renamed or filed it
    // meanwhile. What they changed stays; what they wrote is kept above Tentey's notes.
    const now = find(id);
    if (!now) return;
    const renamed = now.title !== note.title;
    const refiled = now.folder !== note.folder;
    notes.update(id, {
      status: 'ready',
      title: renamed ? now.title : out.title.trim() || now.title,
      kind: out.kind,
      summary: out.summary.trim(),
      blocks: now.edited && now.blocks.some((b) => b.text.trim()) ? [...now.blocks, ...blocksFrom(out)] : blocksFrom(out),
      people: tidy(out.people).slice(0, 12),
      remember,
      folder: refiled ? now.folder : (fileIn(out.folder) ?? now.folder),
      plans: out.plans.map((p) => ({ id: uid('plan'), title: p.title.trim(), start: p.start, minutes: p.minutes })),
      updatedAt: Date.now(),
      eventTitle: events[0]?.title,
    });
    remember.forEach((r) => useNotes.getState().addMemory(r, id));
    track('note_written', { minutes: Math.round((find(id)?.seconds ?? 0) / 60), sections: out.sections.length, plans: out.plans.length });
    cleanup(id);
    noteReady(id);
    if (useSettings.getState().textRecaps) void flushNow().then(() => textNote(id)).catch(() => {});
  } catch (err) {
    fail(id, err);
  } finally {
    running.delete(id);
  }
}

/** Waits between automatic tries of a failed note: soon, then longer. */
const RETRY_WAITS = [20_000, 90_000, 300_000];
/** At most this many automatic tries per note each time the app runs. */
const MAX_TRIES = 6;
const tries = new Map<string, number>();
const waiting = new Map<string, ReturnType<typeof setTimeout>>();

/** One automatic try; if it fails for a reason that can pass, the next one is lined up. */
async function attempt(id: string) {
  waiting.delete(id);
  const status = find(id)?.status;
  // Finished meanwhile (or deleted): nothing to do, and never write a ready note over.
  if (!status || status === 'ready' || status === 'empty') {
    tries.delete(id);
    return;
  }
  const n = (tries.get(id) ?? 0) + 1;
  tries.set(id, n);
  await finishNote(id);
  if (find(id)?.status !== 'failed') return;
  const wait = RETRY_WAITS[n - 1];
  if (permanent.has(id) || wait === undefined || n >= MAX_TRIES) return;
  waiting.set(id, setTimeout(() => void attempt(id), wait));
}

/** Try again (the note's Retry): straight away, in place of any automatic try still waiting. */
export function retryNote(id: string) {
  clearTimeout(waiting.get(id));
  waiting.delete(id);
  return finishNote(id);
}

/**
 * Tries again, by itself, notes that failed or got stuck half way (the app was closed or put away
 * mid-write): at launch and whenever the app comes back to the front. Skips the note being
 * recorded, notes already in hand or waiting for their next try, and failures waiting won't fix.
 */
export function retryStuck(openId: string | null) {
  // Never asks about AI by itself: with it off, a failed note waits for its Retry.
  const ai = useSettings.getState().aiConsent;
  for (const n of useNotes.getState().notes) {
    if (n.id === openId || running.has(n.id) || waiting.has(n.id) || permanent.has(n.id)) continue;
    if ((tries.get(n.id) ?? 0) >= MAX_TRIES) continue;
    if ((n.status === 'failed' && ai) || n.status === 'transcribing' || n.status === 'writing') void attempt(n.id);
  }
}

/** The folder Tentey picked: an existing one (matched case-blind), or a new one it adds to your list. */
function fileIn(folder: string): string | undefined {
  const name = folder.trim();
  if (!name) return undefined;
  const { folders, set } = useSettings.getState();
  const known = folders.find((f) => f.toLowerCase() === name.toLowerCase());
  if (known) return known;
  set({ folders: [...folders, name].slice(0, 60) });
  return name;
}

/** Once the text is safe, the audio goes: nothing recorded stays on the phone. */
function cleanup(id: string) {
  const list = segs(id);
  list.forEach((s) => discardAudio(s.uri));
  useSegments.getState().set(
    id,
    list.map((s) => ({ ...s, uri: null, text: s.text ?? '' })),
  );
}

/** Throws a note and its audio away. */
export function deleteNote(id: string) {
  segs(id).forEach((s) => discardAudio(s.uri));
  useSegments.getState().drop(id);
  useNotes.getState().remove(id);
}

/** Notes left mid-way when the app was closed get finished at launch, and failed ones tried again. */
export function resumeUnfinished(openId: string | null) {
  for (const n of useNotes.getState().notes) {
    if (n.id !== openId && n.status === 'listening' && !running.has(n.id)) void attempt(n.id);
  }
  retryStuck(openId);
}

type Persisted = { persist: { hasHydrated: () => boolean; onFinishHydration: (fn: () => void) => () => void } };
const hydrated = (store: Persisted) =>
  new Promise<void>((resolve) => {
    if (store.persist.hasHydrated()) return resolve();
    const off = store.persist.onFinishHydration(() => {
      off();
      resolve();
    });
  });

/** Resolves once notes, segments and settings have been read back from the phone (that storage is async). */
export const storesReady = (): Promise<void> => Promise.all([hydrated(useNotes), hydrated(useSegments), hydrated(useSettings)]).then(() => {});

const letter = (speaker: number) => String.fromCharCode(65 + (Math.abs(Math.round(speaker)) % 26));
const multi = (s: Segment): Turn[] | null => (s.turns && new Set(s.turns.map((t) => t.speaker)).size > 1 ? s.turns : null);

/** The transcript as the brain reads it: numbered stretches, voices labelled where there were several. */
export function transcriptScript(list: Segment[]): string {
  return list
    .map((s, i) => {
      const turns = multi(s);
      const body = (turns ? turns.map((t) => `Voice ${letter(t.speaker)}: ${t.text}`).join('\n') : (s.text ?? '')).trim();
      return body ? `[Stretch ${i + 1}]\n${body}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
}

/** The transcript for reading: a new paragraph each time the voice changes. */
export function readableTranscript(list: Segment[]): string {
  return list
    .map((s) => {
      const turns = multi(s);
      return turns ? turns.map((t) => `${letter(t.speaker)}: ${t.text}`).join('\n\n') : (s.text ?? '');
    })
    .filter((t) => t.trim())
    .join('\n\n');
}
