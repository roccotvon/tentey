import { File } from 'expo-file-system';

import { blocksFrom } from '@/domain/blocks';
import type { Note, Segment, Turn } from '@/domain/types';
import { uid } from '@/lib/id';
import { track } from '@/lib/analytics';
import { eventsBetween } from '@/services/calendar';
import { explain, textNote, timezone, transcribe, writeNotes } from '@/services/cloud';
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
 * Any failure lands on `failed` with the audio kept, and retryNote() picks up where it stopped.
 */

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

async function transcribeAt(id: string, index: number): Promise<void> {
  const seg = segs(id)[index];
  if (!seg || seg.text !== null || !seg.uri) return;
  try {
    const { text, turns } = await transcribe(seg.uri, hint());
    useSegments.getState().patch(id, index, { text, turns });
  } catch {
    // Left as null: finishNote() tries again, and a failed note keeps the file for a retry.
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

/** The conversation is over (or Try again): transcribe what's left, then write the bullets. */
export async function finishNote(id: string, seconds?: number): Promise<void> {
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
      notes.update(id, { status: 'failed', error: 'Part of it couldn’t be transcribed yet. Your audio is kept; try again.' });
      return;
    }

    const script = transcriptScript(segs(id));
    const note = find(id);
    if (!note) return;
    // No words at all (TV hum, a pocket, wind): there was never a conversation to keep.
    if (!script.trim()) {
      deleteNote(id);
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
    });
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
    notes.update(id, { status: 'failed', error: explain(err) });
  } finally {
    running.delete(id);
  }
}

export const retryNote = (id: string) => finishNote(id);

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

/** Notes left mid-way when the app was closed get finished at launch. */
export function resumeUnfinished(openId: string | null) {
  for (const n of useNotes.getState().notes) {
    if (n.id === openId) continue;
    if (n.status === 'listening' || n.status === 'transcribing' || n.status === 'writing') void finishNote(n.id);
  }
}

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
