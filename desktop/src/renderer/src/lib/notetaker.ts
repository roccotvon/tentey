import { useEffect, useState, useSyncExternalStore } from 'react';

import { loadPrefs } from './prefs';
import { supabase } from './supabase';

/**
 * Takes notes of a meeting, in the background, the same way the phone does:
 * 1. records your microphone and the computer's own sound (the other people in the call), mixed;
 * 2. every few minutes closes a stretch and has it transcribed while the meeting goes on;
 * 3. when the meeting ends, has the transcript written up as notes and saves them to your
 *    account, so they're on your phone too. The audio is never kept.
 *
 * Started by the meeting watcher (main/meetings.ts) or by hand; stopped by hand or when the
 * meeting app lets go of the microphone.
 */

export type Phase = 'idle' | 'starting' | 'recording' | 'finishing';
export type NotetakerState = {
  phase: Phase;
  app: string;
  startedAt: number;
  /** A problem worth showing, in plain words. */
  error: string;
  /** The last notes written, for a moment after. */
  ready: { id: string; title: string } | null;
  /** The meeting's name, if you gave it one while recording. */
  title: string;
  /** What you typed while recording; kept above Tentey's notes. */
  typed: string;
  /** What's being heard: your microphone, and the computer's own sound (the others in the call). */
  sources: { mic: boolean; computer: boolean };
  /** Meetings heard and transcribed whose notes couldn't be written yet, kept here to try again. */
  pending: Pending[];
};

/**
 * A meeting whose write-up failed (the server too slow, no connection, a limit). Its transcript is
 * kept on this computer, never lost, until the notes are written or you discard it.
 */
export type Pending = {
  id: string;
  startedAt: number;
  endedAt: number;
  app: string;
  title: string;
  typed: string;
  transcript: string;
  timezone: string;
  error: string;
  busy?: boolean;
};

let state: NotetakerState = { phase: 'idle', app: '', startedAt: 0, error: '', ready: null, title: '', typed: '', sources: { mic: false, computer: false }, pending: [] };
const listeners = new Set<() => void>();
const set = (p: Partial<NotetakerState>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
};
export const useNotetaker = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

/** The same, outside React: what it's doing now, and a call when that changes. */
export const notetakerState = () => state;
export function onNotetaker(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The time now, ticking every second while `on`, for timers. */
export function useTicker(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** 63:05 or 1:03:05. */
export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
}

const STRETCH_MS = 3 * 60_000;
const MIME = ['audio/webm;codecs=opus', 'audio/webm'].find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? 'audio/webm';

type Stretch = { at: number; text: string | null; turns: { speaker: number; text: string }[]; work: Promise<void>; daily?: boolean };

let userId = '';
let name = '';
let ctx: AudioContext | null = null;
let dest: MediaStreamAudioDestinationNode | null = null;
let mixed: MediaStream | null = null;
type Kind = 'mic' | 'computer';
/** What's plugged into the recording now. Either can be swapped mid-meeting without a gap in the notes. */
const plugged: Record<Kind, { stream: MediaStream; node: MediaStreamAudioSourceNode } | null> = { mic: null, computer: null };
let recorder: MediaRecorder | null = null;
let cutTimer: ReturnType<typeof setInterval> | undefined;
let hushTimer: ReturnType<typeof setInterval> | undefined;
/**
 * Below this level counts as silence. Ten quiet minutes in a row end notes you started yourself;
 * during a call only the call ending stops them. Two quiet minutes in a call say so, once.
 */
const SILENT = 0.015;
const SILENCE_MS = 10 * 60_000;
const UNHEARD_MS = 2 * 60_000;
let stretches: Stretch[] = [];
let onNoteSaved: (() => void) | null = null;
let meters: { mic: AnalyserNode | null; computer: AnalyserNode | null } = { mic: null, computer: null };

/** How loud each source is right now, 0 to 1, for the level meters. */
export function levels(): { mic: number; computer: number } {
  const read = (a: AnalyserNode | null) => {
    if (!a) return 0;
    const buf = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.min(1, Math.sqrt(sum / buf.length) * 4);
  };
  return { mic: read(meters.mic), computer: read(meters.computer) };
}

/** Names the meeting or updates what you typed, while it records. */
export const setLive = (p: { title?: string; typed?: string }) => set(p);

const token = async () => (await supabase.auth.getSession()).data.session?.access_token ?? '';

/** Who's signed in, so notes go to the right account. Called when the app opens or the account changes. */
export function setAccount(id: string, displayName: string, saved?: () => void) {
  userId = id;
  name = displayName;
  onNoteSaved = saved ?? null;
  set({ pending: loadPending().map((p) => ({ ...p, busy: false })) });
}

const pendingKey = () => `tentey.pending.${userId}`;
function loadPending(): Pending[] {
  if (!userId) return [];
  try {
    const list = JSON.parse(localStorage.getItem(pendingKey()) ?? '[]') as Pending[];
    return Array.isArray(list) ? list.filter((p) => p && typeof p.transcript === 'string') : [];
  } catch {
    return [];
  }
}
function storePending(list: Pending[]) {
  set({ pending: list });
  try {
    localStorage.setItem(pendingKey(), JSON.stringify(list.map(({ busy: _busy, ...p }) => p)));
  } catch {
    // Out of room: it's still on screen until Tentey closes.
  }
}

async function transcribeStretch(s: Stretch, blob: Blob) {
  const audio = await blob.arrayBuffer();
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await window.tentey.notes.transcribe(audio, blob.type || MIME, await token());
    if (res.ok) {
      s.text = res.value.text;
      s.turns = res.value.turns;
      return;
    }
    // Their plan, today's limit or a sign-in problem won't fix itself by trying again.
    if (res.status === 429 && res.code === 'daily') {
      s.daily = true;
      break;
    }
    if (res.status === 401 || res.status === 402 || res.status === 413) break;
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

/** Starts a fresh stretch on the mixed stream, closing the one before (if any). */
function cut() {
  if (!mixed) return;
  const prev = recorder;
  const next = new MediaRecorder(mixed, { mimeType: MIME, audioBitsPerSecond: 32_000 });
  const chunks: Blob[] = [];
  const stretch: Stretch = { at: Date.now(), text: null, turns: [], work: Promise.resolve() };
  let done!: () => void;
  stretch.work = new Promise<void>((r) => (done = r));
  next.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  next.onstop = () => {
    const blob = new Blob(chunks, { type: MIME });
    void (blob.size > 2000 ? transcribeStretch(stretch, blob) : Promise.resolve((stretch.text = ''))).finally(done);
  };
  next.start(1000);
  stretches.push(stretch);
  recorder = next;
  if (prev && prev.state !== 'inactive') prev.stop();
}

const MIC: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

/** Puts a source into the recording (and its meter), in place of the one before. */
function plug(kind: Kind, stream: MediaStream) {
  if (!ctx || !dest) return void stream.getTracks().forEach((t) => t.stop());
  unplug(kind);
  const node = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  node.connect(dest);
  node.connect(an);
  plugged[kind] = { stream, node };
  meters = { ...meters, [kind]: an };
  // A headset unplugged or switched off ends its track: pick up whatever Windows uses now.
  stream.getAudioTracks()[0]?.addEventListener('ended', () => void reopen(kind));
  set({ sources: { ...state.sources, [kind]: true } });
}
function unplug(kind: Kind) {
  const p = plugged[kind];
  if (!p) return;
  plugged[kind] = null;
  p.node.disconnect();
  p.stream.getTracks().forEach((t) => t.stop());
  meters = { ...meters, [kind]: null };
}

/** The computer's own sound (the others in the call), as an audio-only stream, or null. */
async function computerSound(): Promise<MediaStream | null> {
  const sys = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true }).catch(() => null);
  if (!sys) return null;
  sys.getVideoTracks().forEach((t) => t.stop());
  if (sys.getAudioTracks().length) return sys;
  sys.getTracks().forEach((t) => t.stop());
  return null;
}

/**
 * Opens a source again on whatever device Windows uses now. AirPods and other Bluetooth headsets
 * switch to their call mode, and become the microphone and speaker, once a call starts: notes
 * that kept the devices from before would hear nothing for the rest of the meeting.
 */
const reopening: Record<Kind, boolean> = { mic: false, computer: false };
async function reopen(kind: Kind) {
  if (!ctx || reopening[kind] || state.phase !== 'recording') return;
  reopening[kind] = true;
  const session = ctx;
  try {
    const fresh = kind === 'mic' ? await navigator.mediaDevices.getUserMedia({ audio: MIC }).catch(() => null) : await computerSound();
    if (!fresh) return;
    if (ctx !== session || state.phase !== 'recording') return void fresh.getTracks().forEach((t) => t.stop());
    plug(kind, fresh);
    if (session.state !== 'running') await session.resume().catch(() => undefined);
  } finally {
    reopening[kind] = false;
  }
}
let deviceTimer: ReturnType<typeof setTimeout> | undefined;
/** Devices came or went (headphones connected, a call switched them to their call mode): follow them. */
function devicesChanged() {
  clearTimeout(deviceTimer);
  // Windows changes several things at once; wait for it to settle.
  deviceTimer = setTimeout(() => {
    void reopen('mic');
    void reopen('computer');
  }, 1500);
}

/** Starts taking notes. `auto` when a meeting started it rather than you. */
export async function startNotes(app: string, auto: boolean) {
  if (state.phase !== 'idle') return;
  if (!userId) {
    if (auto) window.tentey.notes.failed('Sign in to Tentey to take notes of your calls.');
    return;
  }
  if (loadPrefs(userId).aiConsent !== true) {
    const why = 'Turn on Tentey’s AI in Account, under Privacy, to take notes of meetings.';
    set({ error: why });
    if (auto) window.tentey.notes.failed(why);
    return;
  }
  set({ phase: 'starting', app, error: '', ready: null, title: '', typed: '' });
  let sysAsk: Promise<MediaStream | null> = Promise.resolve(null);
  try {
    if (!(await window.tentey.notes.askMic())) throw new Error('Tentey needs the microphone. Allow it in System Settings, Privacy & Security.');
    // The other people in the call come through the computer's own sound. It's asked for alongside
    // the microphone, and recording starts as soon as the microphone is ready: the call's sound
    // joins the moment it arrives, so nothing waits on it.
    sysAsk = computerSound();
    const mic = await navigator.mediaDevices.getUserMedia({ audio: MIC });
    ctx = new AudioContext();
    dest = ctx.createMediaStreamDestination();
    plug('mic', mic);
    set({ sources: { mic: true, computer: false } });
    const session = ctx;
    void sysAsk.then((sys) => {
      if (!sys) return;
      // Notes stopped (or never started) in the meantime: let it go.
      if (ctx !== session) return void sys.getTracks().forEach((t) => t.stop());
      plug('computer', sys);
    });
    navigator.mediaDevices.addEventListener('devicechange', devicesChanged);
    // Without it, notes come from the microphone alone (fine on speakers, thinner on headphones).
    mixed = dest.stream;
    stretches = [];
    cut();
    cutTimer = setInterval(cut, STRETCH_MS);
    // The meeting ending frees the microphone, and that stops the notes. When there's no call to
    // watch (notes you started yourself), a long silence on both sources ends them instead.
    let quietSince = Date.now();
    let warned = false;
    hushTimer = setInterval(() => {
      if (session.state === 'suspended') void session.resume().catch(() => undefined);
      const l = levels();
      if (l.mic > SILENT || l.computer > SILENT) {
        quietSince = Date.now();
        return;
      }
      const quiet = Date.now() - quietSince;
      void window.tentey.notes.meeting().then((m) => {
        if (state.phase !== 'recording' || ctx !== session) return;
        if (!m.active) {
          if (quiet > SILENCE_MS) void stopNotes();
          return;
        }
        // A call is on and nothing has come through: try the devices Windows uses now, and say so once.
        if (quiet > UNHEARD_MS && !warned) {
          warned = true;
          void reopen('mic');
          void reopen('computer');
          window.tentey.notify('Tentey can’t hear this call', 'Nothing has come through for two minutes. Check your microphone and that the call’s sound is playing on this computer.', 'notes');
        }
      });
    }, 2000);
    set({ phase: 'recording', startedAt: Date.now(), sources: { mic: true, computer: !!meters.computer } });
    window.tentey.notes.recording(true, { app });
    // Stop pressed on the pill while the microphone was still getting ready.
    if (stopSoon) {
      stopSoon = false;
      void stopNotes();
    }
  } catch (e) {
    stopSoon = false;
    void sysAsk.then((sys) => sys?.getTracks().forEach((t) => t.stop()));
    teardown();
    const message = e instanceof Error && /permission|denied|notallowed/i.test(`${e.name} ${e.message}`) ? 'Tentey couldn’t use the microphone. Allow it in your system’s privacy settings.' : e instanceof Error ? e.message : 'Couldn’t start taking notes.';
    set({ phase: 'idle', error: message });
    window.tentey.notes.failed(message);
  }
}

function teardown() {
  clearInterval(cutTimer);
  cutTimer = undefined;
  clearInterval(hushTimer);
  hushTimer = undefined;
  clearTimeout(deviceTimer);
  navigator.mediaDevices.removeEventListener('devicechange', devicesChanged);
  unplug('mic');
  unplug('computer');
  void ctx?.close().catch(() => undefined);
  ctx = null;
  dest = null;
  mixed = null;
  meters = { mic: null, computer: null };
}

/** What you typed, as note lines: "- " or "• " lines become bullets, the rest plain text. */
function typedBlocks(text: string) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  return [
    { id: uid('b'), type: 'h' as const, text: 'Your notes', icon: 'topic' },
    ...lines.map((l) => (/^[-•*]\s+/.test(l) ? { id: uid('b'), type: 'li' as const, text: l.replace(/^[-•*]\s+/, '') } : { id: uid('b'), type: 'p' as const, text: l })),
  ];
}

const letter = (n: number) => String.fromCharCode(65 + (Math.abs(Math.round(n)) % 26));
/** The transcript as Tentey's writer reads it, the same shape the phone sends. */
function script(list: Stretch[]): string {
  return list
    .map((s, i) => {
      const multi = s.turns.length && new Set(s.turns.map((t) => t.speaker)).size > 1;
      const body = (multi ? s.turns.map((t) => `Voice ${letter(t.speaker)}: ${t.text}`).join('\n') : (s.text ?? '')).trim();
      return body ? `[Stretch ${i + 1}]\n${body}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
}

type Out = {
  title?: string;
  kind?: string;
  summary?: string;
  sections?: { heading?: string; icon?: string; bullets?: string[] }[];
  todos?: { text?: string; due?: string | null }[];
  people?: string[];
  remember?: string[];
  followups?: string[];
  folder?: string;
  plans?: { title?: string; start?: string; minutes?: number }[];
};

let seq = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const KINDS = ['meeting', 'class', 'convo', 'thought', 'call', 'other'];
const ICONS = ['decision', 'action', 'numbers', 'money', 'timeline', 'people', 'idea', 'question', 'risk', 'learning', 'goal', 'topic'];

/** Notes in the phone's shape: headings with bullets, then next steps, then what's still open. */
function blocksFrom(out: Out) {
  const blocks: { id: string; type: 'h' | 'li' | 'todo' | 'p'; text: string; done?: boolean; due?: string; icon?: string }[] = [];
  const b = (type: 'h' | 'li' | 'todo', text: string, extra = {}) => blocks.push({ id: uid('b'), type, text, ...extra });
  for (const s of out.sections ?? []) {
    const bullets = (s.bullets ?? []).map((x) => x.trim()).filter(Boolean);
    if (!bullets.length) continue;
    if (s.heading?.trim()) b('h', s.heading.trim(), { icon: ICONS.includes(s.icon ?? '') ? s.icon : 'topic' });
    bullets.forEach((x) => b('li', x));
  }
  const todos = (out.todos ?? []).filter((t) => t.text?.trim());
  if (todos.length) {
    b('h', 'Next steps', { icon: 'action' });
    todos.forEach((t) => b('todo', t.text!.trim(), { done: false, ...(t.due ? { due: t.due } : {}) }));
  }
  const open = (out.followups ?? []).map((f) => f.trim()).filter(Boolean);
  if (open.length) {
    b('h', 'Still open', { icon: 'question' });
    open.forEach((f) => b('li', f));
  }
  return blocks;
}

/** Stops recording, then transcribes what's left, writes the notes and saves them. */
let stopSoon = false;
/** Start taking notes, or stop if it already is: the shortcut and the command bar. */
export function toggleNotes() {
  if (state.phase === 'recording') void stopNotes();
  else if (state.phase === 'idle') void startNotes('Tentey', false);
}

export async function stopNotes() {
  if (state.phase === 'starting') stopSoon = true;
  if (state.phase !== 'recording') return;
  const startedAt = state.startedAt;
  const endedAt = Date.now();
  set({ phase: 'finishing' });
  window.tentey.notes.recording(false);
  const last = recorder;
  recorder = null;
  if (last && last.state !== 'inactive') last.stop();
  teardown();
  try {
    await Promise.all(stretches.map((s) => s.work));
    if (stretches.some((s) => s.daily)) throw new Error('You’ve reached today’s limit for this. It resets tomorrow.');
    if (stretches.some((s) => s.text === null)) throw new Error('Part of the meeting couldn’t be transcribed. Check your connection.');
    const transcript = script(stretches);
    stretches = [];
    const mine = typedBlocks(state.typed);
    const named = state.title.trim();
    // Nobody spoke (a test, a muted call, a short check): nothing to write up and nothing wrong.
    // Whatever you typed is still kept as a note.
    if (!transcript.trim()) {
      if (mine.length) await save({ title: named || 'Meeting notes', summary: '', blocks: mine }, startedAt, endedAt);
      else {
        set({ phase: 'idle', error: '', title: '', typed: '' });
        window.tentey.notes.nothing();
      }
      return;
    }
    const job: Pending = {
      id: uid('pend'),
      startedAt,
      endedAt,
      app: state.app,
      title: named,
      typed: state.typed,
      transcript,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      error: '',
    };
    try {
      await save(fieldsFrom(job, await writeUp(job)), startedAt, endedAt, true);
    } catch (e) {
      // The meeting is never lost: its transcript stays here, Notes offers Try again, and Tentey
      // tries once more by itself in a minute.
      const why = e instanceof Error ? e.message : 'Couldn’t write your notes.';
      storePending([{ ...job, error: why }, ...state.pending]);
      set({ phase: 'idle', error: '', title: '', typed: '' });
      window.tentey.notes.failed(`${why} The meeting is kept in Notes.`);
      setTimeout(() => void retryPending(job.id), 60_000);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Couldn’t write your notes.';
    set({ phase: 'idle', error: message });
    window.tentey.notes.failed(message);
  }
}

/** Writes up a transcript as notes. A slow or unreachable server gets one more try. */
async function writeUp(job: Pending): Promise<Out> {
  for (let attempt = 0; ; attempt++) {
    const res = await window.tentey.notes.write(
      {
        transcript: job.transcript,
        startedAt: new Date(job.startedAt).toISOString(),
        endedAt: new Date(job.endedAt).toISOString(),
        timezone: job.timezone,
        name: name || undefined,
        folders: [],
        events: [],
      },
      await token(),
    );
    if (res.ok) {
      const raw = res.value as Record<string, unknown> | null;
      return ((raw && typeof raw === 'object' && 'notes' in raw ? raw.notes : raw) ?? {}) as Out;
    }
    const passing = res.status === 0 || res.status >= 500 || (res.status === 429 && res.code !== 'daily' && res.code !== 'limit');
    if (passing && attempt < 1) {
      await new Promise((r) => setTimeout(r, 4000));
      continue;
    }
    throw new Error(
      res.status === 429 && res.code === 'daily'
        ? 'You’ve reached today’s limit for this. It resets tomorrow.'
        : res.code === 'limit'
          ? 'You’ve used this month’s free notes.'
          : res.status === 402
            ? 'Notes need a Tentey subscription.'
            : res.status === 0
              ? 'Couldn’t reach Tentey. Check your connection.'
              : res.status === 504
                ? 'Tentey took too long writing your notes.'
                : 'Couldn’t write your notes.',
    );
  }
}

/** The note's fields from the write-up, with what you typed and named kept on top. */
function fieldsFrom(job: Pending, out: Out) {
  const mine = typedBlocks(job.typed);
  return {
    title: job.title.trim() || out.title?.trim() || `${job.app && job.app !== 'Tentey' ? `${job.app} meeting` : 'Meeting'}`,
    kind: KINDS.includes(out.kind ?? '') ? out.kind : 'meeting',
    summary: out.summary?.trim() ?? '',
    blocks: [...mine, ...blocksFrom(out)],
    people: (out.people ?? []).map((p) => p.trim()).filter(Boolean).slice(0, 12),
    remember: (out.remember ?? []).map((p) => p.trim()).filter(Boolean).slice(0, 5),
    ...(out.folder?.trim() ? { folder: out.folder.trim() } : {}),
    plans: (out.plans ?? []).filter((p) => p.title && p.start).map((p) => ({ id: uid('plan'), title: p.title!.trim(), start: p.start!, minutes: p.minutes ?? 30 })),
    ...(mine.length ? { edited: true } : {}),
  };
}

/** Tries again to write up a kept meeting. True when its notes are saved. */
export async function retryPending(id: string): Promise<boolean> {
  const job = state.pending.find((p) => p.id === id);
  if (!job || job.busy) return false;
  set({ pending: state.pending.map((p) => (p.id === id ? { ...p, busy: true, error: '' } : p)) });
  try {
    await save(fieldsFrom(job, await writeUp(job)), job.startedAt, job.endedAt, false);
    storePending(state.pending.filter((p) => p.id !== id));
    return true;
  } catch (e) {
    const why = e instanceof Error ? e.message : 'Couldn’t write your notes.';
    storePending(state.pending.map((p) => (p.id === id ? { ...p, busy: false, error: why } : p)));
    return false;
  }
}

/** Lets a kept meeting go, transcript and all. */
export const dropPending = (id: string) => storePending(state.pending.filter((p) => p.id !== id));

/**
 * Saves a note to your account in the phone's shape, so it's on your iPhone too. `live` when it's
 * the meeting just recorded (rather than a kept one written up later, maybe while another records).
 */
async function save(fields: { title: string; summary: string; blocks: unknown[]; [k: string]: unknown }, startedAt: number, endedAt: number, live = true) {
  const now = Date.now();
  const note = {
    id: uid('note'),
    status: 'ready',
    source: 'heard',
    startedAt,
    endedAt,
    updatedAt: now,
    seconds: Math.round((endedAt - startedAt) / 1000),
    kind: 'meeting',
    people: [],
    remember: [],
    ...fields,
  };
  const { error } = await supabase.from('notes').upsert({
    id: note.id,
    data: note,
    title: note.title,
    folder: (note as { folder?: string }).folder ?? null,
    started_at: new Date(startedAt).toISOString(),
    updated_at: new Date(now).toISOString(),
    deleted: false,
  });
  if (error) throw new Error('Your notes were written but couldn’t be saved. Check your connection.');
  if (live) set({ phase: 'idle', ready: { id: note.id, title: note.title }, error: '', title: '', typed: '' });
  else set({ ready: { id: note.id, title: note.title } });
  window.tentey.notes.ready(note.title);
  onNoteSaved?.();
}

export const clearNotice = () => set({ ready: null, error: '' });

/** Hooks the tray and the meeting watcher up to the recorder. Returns an unsubscribe. */
export function listen(): () => void {
  const offs = [
    window.tentey.notes.on('notes:start', (p) => {
      const { app, auto } = (p ?? {}) as { app?: string; auto?: boolean };
      void startNotes(app ?? 'Tentey', Boolean(auto));
    }),
    window.tentey.notes.on('notes:stop', () => void stopNotes()),
    window.tentey.notes.on('notes:meeting-ended', () => void stopNotes()),
  ];
  return () => offs.forEach((o) => o());
}
