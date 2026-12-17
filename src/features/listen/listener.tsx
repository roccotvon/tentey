import {
  AudioModule,
  AudioQuality,
  IOSOutputFormat,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';
import { AppState, Linking, Platform, type AppStateStatus } from 'react-native';
import { makeMutable, withTiming } from 'react-native-reanimated';
import { create } from 'zustand';

import { track } from '@/lib/analytics';
import { alert } from '@/lib/dialog';
import { eventsBetween } from '@/services/calendar';
import { cloudAvailable } from '@/services/cloud';
import { recordingPaused } from '@/services/notify';
import { useSettings } from '@/state/settings';
import { haptics } from '@/theme/haptics';
import type { RecordingProps } from '@/widgets/RecordingActivity';

import { hideRecording, onRecordingAction, showRecording, touchRecording, updateRecording } from './liveActivity';
import { addSegment, deleteNote, discardAudio, finishNote, resumeUnfinished, retryStuck, startNote, storesReady, trailingWordless } from './pipeline';

/**
 * Always-on listening. Switched on, Tentey keeps hearing what's said around the phone (behind other
 * apps, with the screen locked) until it's switched off, and writes each conversation up as its own
 * note. It is mounted above the router so it carries on wherever they are in the app.
 *
 * The audio is cut into three-minute segments that are transcribed as it goes. A segment where
 * nobody spoke is deleted unsent; six quiet minutes close the note in hand, so a day of listening
 * becomes a handful of notes, one per conversation, rather than one endless one.
 *
 * iOS keeps the recording going with the background-audio mode, but can still take the microphone
 * (a phone call, Siri, another app recording). Then what was heard is kept, recording shows as
 * paused ("Tap to open Tentey"), and Tentey tries to pick the microphone back up: every so often
 * while it's behind other apps, and straight away when it comes back to the front. A microphone
 * that keeps "recording" but hands over pure silence counts as taken too.
 *
 * Two ways to run, one recorder:
 *   always  "Listen all day": stays on across launches, splits the day into one note per conversation
 *   note    "Record a note": one note from Record to Stop, nothing thrown away for being quiet,
 *           and it doesn't come back on by itself next launch
 */

const BACKGROUND = Platform.OS === 'ios';
/** One segment: about 0.7 MB at 32 kbps, well inside the server's 4 MB upload limit. */
const SEGMENT_MS = 180_000;
const POLL_MS = 250;
/** Louder than this (dBFS) is someone talking, or near enough. Low on purpose: a wrong "quiet" loses audio. */
const VOICE_DB = -50;
/** This many quiet segments in a row (six minutes) and the conversation is over. */
const QUIET_SPLIT = 2;
const KEEP_AWAKE_TAG = 'again-listening';
/** How often the lock-screen card hears from the app, so it can tell if the app was killed. */
const HEARTBEAT_MS = 5 * 60_000;
/** At or below this (dBFS) the microphone hands over nothing at all: digital silence, never a quiet room. */
const DEAD_DB = -100;
/** This long of digital silence and the microphone counts as taken. */
const DEAD_MS = 20_000;
/** While the microphone is taken and Tentey is behind other apps, how often it tries to pick it back up. */
const MIC_RETRY_MS = 30_000;

const MODE = {
  allowsRecording: true,
  playsInSilentMode: true,
  interruptionMode: 'mixWithOthers' as const,
  ...(BACKGROUND ? { allowsBackgroundRecording: true } : {}),
};

/**
 * 24 kHz mono AAC at 32 kbps is plenty for speech. Three minutes is about 0.7 MB, so even a segment
 * that couldn't be cut on time for a quarter of an hour stays under the server's 4 MB.
 */
const OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 24000,
  numberOfChannels: 1,
  bitRate: 32000,
  isMeteringEnabled: true,
  directory: 'document',
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.HIGH, sampleRate: 24000 },
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac', sampleRate: 24000 },
  web: { mimeType: 'audio/webm', bitsPerSecond: 32000 },
};

export type ListenPhase = 'off' | 'starting' | 'listening' | 'paused' | 'stopping';
export type ListenMode = 'always' | 'note';

type State = {
  /** 0 when off; otherwise this run's number (the recorder exists while it's set). */
  run: number;
  phase: ListenPhase;
  /** All-day listening, or one voice note from Record to Stop. */
  mode: ListenMode;
  /** What's being recorded, as the lock screen names it: the meeting on now, "Voice note" or "Taking notes". */
  title: string;
  /** Seconds heard this run. */
  seconds: number;
  /** Paused by the phone (iOS took the mic), not by them. */
  interrupted: boolean;
  /** Notes written this run. */
  notes: number;
  /** The note being heard right now, if anyone is talking. */
  openNote: string | null;
};

const OFF: State = { run: 0, phase: 'off', mode: 'always', title: '', seconds: 0, interrupted: false, notes: 0, openNote: null };

export const useListener = create<State>()(() => ({ ...OFF }));
const set = (s: Partial<State>) => useListener.setState(s);

/** The room's voice level, 0..1, for the orb. */
export const roomLevel = makeMutable(0);
const toLevel = (db: number | undefined) => (db === undefined ? 0 : Math.min(1, Math.max(0, (db + 55) / 45)));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Mic = ReturnType<typeof useAudioRecorder>;

/** The meeting on the calendar right now, if there is one, else a plain name for what's recording. */
function recordingTitle(mode: ListenMode): string {
  const now = Date.now();
  const meeting = eventsBetween(now - 60_000, now + 60_000)[0];
  return meeting?.title.trim() || (mode === 'note' ? 'Voice note' : 'Taking notes');
}

/** The recorder's own clock moved on since `before`: iOS really is recording (expo-audio's status says so even when iOS refused). */
async function moving(m: Mic, before = 0): Promise<boolean> {
  await sleep(700);
  try {
    return m.currentTime > before + 0.2;
  } catch {
    return true;
  }
}

class Run {
  private noteId: string | null = null;
  /** Two recorders taking turns: the next file starts before the last one stops (see rotate). */
  private idx = 0;
  private rotateAfter = 0;
  private phase: ListenPhase = 'starting';
  private acc = 0;
  private runStart: number | null = null;
  private segAcc = 0;
  private segStart: number | null = null;
  private noteMs = 0;
  private rotating = false;
  private needsPrepare = false;
  private heard = 0;
  private voiced = 0;
  private quietRun = 0;
  private disposed = false;
  private warned = false;
  private written = 0;
  private beat = 0;
  /** How long the microphone has handed over digital silence. */
  private deadMs = 0;
  /** The microphone went silent and was restarted once already: if it goes silent again, stop and say so. */
  private silentOnce = false;
  private resuming = false;
  private retryMicAt = 0;
  private tick: ReturnType<typeof setInterval> | null = null;
  private subs: (() => void)[] = [];

  constructor(
    private readonly mics: [Mic, Mic],
    private readonly mode: ListenMode,
  ) {}

  private get recorder(): Mic {
    return this.mics[this.idx];
  }

  private elapsed() {
    return this.acc + (this.runStart ? Date.now() - this.runStart : 0);
  }
  private segmentMs() {
    return this.segAcc + (this.segStart ? Date.now() - this.segStart : 0);
  }
  /** What the lock-screen card shows right now. */
  private card(): RecordingProps {
    const now = Date.now();
    const paused = this.phase === 'paused';
    const interrupted = useListener.getState().interrupted;
    // iOS only lets an app turn the microphone back on from the front: say so, rather than a Resume that can't work.
    const needsApp = paused && interrupted && AppState.currentState !== 'active';
    const detail = paused
      ? needsApp
        ? 'Tap to open Tentey and keep recording'
        : interrupted
          ? 'Paused by a call'
          : 'Paused'
      : this.mode === 'note'
        ? 'Recording a note'
        : this.written
          ? `Listening  ·  ${this.written} ${this.written === 1 ? 'note' : 'notes'} written`
          : 'Listening';
    const elapsed = this.elapsed();
    return { startedAt: now - elapsed, pausedAt: paused ? now : null, paused, needsApp, long: elapsed > 50 * 60_000, title: useListener.getState().title, detail };
  }

  private go(p: ListenPhase, interrupted = false) {
    this.phase = p;
    set({ phase: p, interrupted });
    // The lock-screen card follows along: a running clock while listening, standing still when paused.
    // It's (re)started every time recording starts or resumes, so it's there however recording began.
    if (p === 'listening') {
      set({ title: recordingTitle(this.mode) });
      showRecording(this.card());
    } else if (p === 'paused') updateRecording(this.card());
    else if (p === 'stopping') hideRecording();
  }

  /** The mic was taken while Tentey is in the background: it can't take it back until it's opened. */
  private lostMicInBackground() {
    if (this.warned) return;
    this.warned = true;
    recordingPaused();
  }
  private freeze() {
    if (this.runStart) this.acc += Date.now() - this.runStart;
    this.runStart = null;
    this.segStart = null;
    this.segAcc = 0;
  }

  async begin() {
    try {
      await setAudioModeAsync(MODE);
      await this.recorder.prepareToRecordAsync(OPTIONS);
      this.recorder.record();
    } catch {
      if (this.disposed) return;
      alert('Couldn’t start listening', 'Something else may be using the microphone. Try again in a moment.');
      useSettings.getState().set({ alwaysOn: false });
      set({ ...OFF });
      return;
    }
    if (this.disposed) return;
    if (!BACKGROUND) void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    this.runStart = Date.now();
    this.segStart = Date.now();
    // A voice note is a note from the first second, so Stop always has something to open.
    if (this.mode === 'note') {
      this.noteId = startNote();
      set({ openNote: this.noteId });
    }
    this.go('listening');
    this.tick = setInterval(() => this.onTick(), POLL_MS);
    const app = AppState.addEventListener('change', (s) => this.onAppState(s));
    this.subs.push(() => app.remove());
  }

  private onTick() {
    this.beat += POLL_MS;
    if (this.beat >= HEARTBEAT_MS) {
      this.beat = 0;
      if (this.phase === 'listening' || this.phase === 'paused') touchRecording(this.card());
    }
    // The microphone was taken while Tentey is behind other apps: the call or Siri may be over by
    // now, so try to pick it back up (iOS allows it sometimes; otherwise it waits to be opened).
    if (BACKGROUND && this.phase === 'paused' && this.needsPrepare && useListener.getState().interrupted && AppState.currentState !== 'active' && Date.now() >= this.retryMicAt) {
      this.retryMicAt = Date.now() + MIC_RETRY_MS;
      void this.resume(true);
    }
    if (this.phase !== 'listening') {
      roomLevel.value = withTiming(0, { duration: POLL_MS });
      return;
    }
    let db: number | undefined;
    let recording = true;
    try {
      const st = this.recorder.getStatus();
      db = st.metering;
      recording = st.isRecording;
    } catch {
      db = undefined;
    }
    // iOS took the microphone (a call, Siri, another app) and the recorder stopped itself.
    if (!recording && !this.rotating) {
      this.micGone();
      return;
    }
    // Or it says it's recording but the microphone hands over nothing at all: taken just the same.
    if (typeof db === 'number' && db <= DEAD_DB) this.deadMs += POLL_MS;
    else {
      this.deadMs = 0;
      if (typeof db === 'number') this.silentOnce = false;
    }
    if (this.deadMs >= DEAD_MS && !this.rotating) {
      this.deadMs = 0;
      this.micGone(true);
      return;
    }
    roomLevel.value = withTiming(toLevel(db), { duration: POLL_MS });
    if (typeof db === 'number') {
      this.heard += 1;
      if (db > VOICE_DB) this.voiced += 1;
    }
    const seconds = Math.floor(this.elapsed() / 1000);
    if (seconds !== useListener.getState().seconds) set({ seconds });
    if (this.segmentMs() >= SEGMENT_MS) void this.rotate();
  }

  /** A segment closed. Talk goes onto the note in hand (starting one if needed); silence is deleted unsent. */
  private keep(uri: string | null, ms: number, always = false) {
    // A voice note keeps every second: a pause to think isn't the end of the conversation.
    const quiet = this.mode === 'always' && !always && this.heard >= 20 && this.voiced / this.heard < 0.02;
    this.heard = 0;
    this.voiced = 0;
    if (!uri) return;
    if (quiet) {
      discardAudio(uri);
      this.quietRun += 1;
      if (this.quietRun >= QUIET_SPLIT) this.closeNote();
      return;
    }
    this.quietRun = 0;
    this.noteMs += ms;
    if (!this.noteId) {
      this.noteId = startNote();
      set({ openNote: this.noteId });
    }
    addSegment(this.noteId, uri, Math.round(this.noteMs / 1000));
  }

  /** The conversation is over: write its note. The next talk starts a new one. */
  private closeNote(): string | null {
    const id = this.noteId;
    if (!id) return null;
    this.noteId = null;
    const seconds = Math.round(this.noteMs / 1000);
    this.noteMs = 0;
    this.quietRun = 0;
    void finishNote(id, seconds, this.mode);
    this.written += 1;
    set({ notes: this.written, openNote: null });
    if (this.phase === 'listening' || this.phase === 'paused') updateRecording(this.card());
    return id;
  }

  /** Segments came back with no words (TV, music, wind): close the note, or drop it if it never had any. */
  private splitIfWordless() {
    const id = this.noteId;
    if (!id || this.mode === 'note') return;
    const { empty, total, pending } = trailingWordless(id);
    if (pending || empty < QUIET_SPLIT) return;
    if (empty < total) {
      this.closeNote();
      return;
    }
    deleteNote(id);
    this.noteId = null;
    this.noteMs = 0;
    set({ openNote: null });
  }

  /**
   * Starts the next three-minute file. The next recorder starts before this one stops, so the
   * microphone never goes quiet: with the screen locked iOS won't let an app start it again, which
   * used to leave the recording stuck at 3:00. If the next one can't start, this file keeps going
   * and it tries again shortly.
   */
  private async rotate() {
    if (this.rotating || this.phase !== 'listening' || Date.now() < this.rotateAfter) return;
    // Android has one microphone recorder at a time (and doesn't record behind other apps).
    if (!BACKGROUND) return this.rotateInPlace();
    this.rotating = true;
    const old = this.recorder;
    const next = this.mics[1 - this.idx];
    const before = next.uri;
    let started = false;
    try {
      await next.prepareToRecordAsync(OPTIONS);
      next.record();
      started = await moving(next);
    } catch {
      started = false;
    }
    if (this.phase !== 'listening' || this.disposed) started = false;
    if (!started) {
      try {
        await next.stop();
      } catch {}
      // Only a file this attempt made: the old uri is a segment that's already kept.
      if (next.uri && next.uri !== before) discardAudio(next.uri);
      this.rotateAfter = Date.now() + 30_000;
      this.rotating = false;
      // In front the simple way works; use it before this file outgrows the upload limit.
      if (AppState.currentState === 'active' && this.segmentMs() >= SEGMENT_MS * 2) await this.rotateInPlace();
      return;
    }
    const ms = this.segmentMs();
    this.idx = 1 - this.idx;
    this.segAcc = 0;
    this.segStart = Date.now();
    try {
      await old.stop();
      this.keep(old.uri, ms);
    } catch {}
    this.rotating = false;
    this.splitIfWordless();
  }

  /** Stop, then start again on the same recorder. Only from the front: iOS refuses the restart behind the lock screen. */
  private async rotateInPlace() {
    if (this.rotating || this.phase !== 'listening') return;
    this.rotating = true;
    const ms = this.segmentMs();
    try {
      await this.recorder.stop();
      this.keep(this.recorder.uri, ms);
      this.segAcc = 0;
      this.segStart = Date.now();
      await this.recorder.prepareToRecordAsync(OPTIONS);
      this.recorder.record();
    } catch {
      // iOS can refuse the mic while Tentey is behind another app: keep what we have, retry on return.
      if (this.phase === 'listening') {
        this.freeze();
        this.needsPrepare = true;
        this.go('paused', true);
        if (AppState.currentState !== 'active') this.lostMicInBackground();
      }
    } finally {
      this.rotating = false;
    }
    this.splitIfWordless();
  }

  pause() {
    if (this.phase !== 'listening') return;
    try {
      this.recorder.pause();
    } catch {}
    if (this.runStart) this.acc += Date.now() - this.runStart;
    if (this.segStart) this.segAcc += Date.now() - this.segStart;
    this.runStart = null;
    this.segStart = null;
    this.go('paused');
  }

  async resume(quietly = false) {
    if (this.phase !== 'paused' || this.resuming) return;
    this.resuming = true;
    try {
      await this.restart(quietly);
    } finally {
      this.resuming = false;
    }
  }

  private async restart(quietly: boolean) {
    try {
      if (this.needsPrepare) {
        await setAudioModeAsync(MODE);
        await this.recorder.prepareToRecordAsync(OPTIONS);
      }
      this.needsPrepare = false;
      const before = this.recorder.currentTime || 0;
      this.recorder.record();
      // Behind the lock screen iOS can refuse quietly: check the recording really moves.
      if (AppState.currentState !== 'active' && !(await moving(this.recorder, before))) {
        try {
          this.recorder.pause();
        } catch {}
        throw new Error('refused');
      }
    } catch {
      if (this.disposed) return;
      if (quietly) this.go('paused', true);
      else alert('Couldn’t keep listening', 'Something else may be using the microphone. Try again in a moment.');
      return;
    }
    if (this.disposed) return;
    this.runStart = Date.now();
    this.segStart = Date.now();
    this.deadMs = 0;
    if (!quietly) haptics.tick();
    this.go('listening');
  }

  /**
   * The microphone stopped giving us sound (`silent`: it still "records", but only silence). In front
   * iOS lets Tentey take it straight back; behind other apps it can't, so recording pauses and says so.
   */
  private micGone(silent = false) {
    if (AppState.currentState !== 'active') {
      void this.lostMic();
      return;
    }
    if (!silent || !this.silentOnce) {
      this.silentOnce = silent;
      void this.recover();
      return;
    }
    // Restarted once and still silent: another app is holding it. Stop clocking time nobody hears.
    void this.lostMic().then((paused) => {
      if (paused) alert('Tentey can’t hear anything', 'Another app may be using the microphone. Stop it there, then tap Resume.');
    });
  }

  /** The recorder stopped under us (a call took the mic). Keep what was captured and start again. */
  private async recover() {
    if (!(await this.keepWhatWasHeard())) return;
    await sleep(400);
    await this.resume(true);
  }

  /** The mic is gone and can't be taken back from here: keep what was captured and show recording as paused. */
  private async lostMic(): Promise<boolean> {
    if (!(await this.keepWhatWasHeard())) return false;
    this.retryMicAt = Date.now() + MIC_RETRY_MS;
    if (AppState.currentState !== 'active') this.lostMicInBackground();
    return true;
  }

  /** Closes the segment at what was really captured and pauses, ready to start a fresh file. False if it couldn't. */
  private async keepWhatWasHeard(): Promise<boolean> {
    if (this.rotating || this.phase !== 'listening') return false;
    this.rotating = true;
    try {
      const st = this.recorder.getStatus();
      const captured = Math.max(0, st.durationMillis || 0);
      const missed = Math.max(0, this.segmentMs() - captured);
      this.acc = Math.max(0, this.elapsed() - missed);
      this.runStart = null;
      this.segStart = null;
      this.segAcc = 0;
      try {
        await this.recorder.stop();
      } catch {}
      this.keep(this.recorder.uri, captured, captured < 20_000);
      this.needsPrepare = true;
      this.go('paused', true);
    } finally {
      this.rotating = false;
    }
    return true;
  }

  private onAppState(s: AppStateStatus) {
    if (s === 'background' && !BACKGROUND && this.phase === 'listening') {
      this.pause();
      set({ interrupted: true });
    }
    if (s === 'active') {
      this.warned = false;
      if (this.phase === 'listening' && BACKGROUND && !this.rotating) {
        let recording = true;
        try {
          recording = this.recorder.getStatus().isRecording;
        } catch {}
        if (!recording) void this.recover();
      } else if (this.phase === 'paused' && useListener.getState().interrupted) {
        void this.resume(true);
      } else if (this.phase === 'paused') updateRecording(this.card());
    }
    if (s === 'background' && this.phase === 'paused') updateRecording(this.card());
  }

  private async close(): Promise<{ uri: string | null; ms: number }> {
    const ms = this.segmentMs();
    if (this.runStart) this.acc += Date.now() - this.runStart;
    this.runStart = null;
    this.segStart = null;
    this.go('stopping');
    while (this.rotating) await sleep(50);
    let uri: string | null = null;
    if (!this.needsPrepare) {
      try {
        await this.recorder.stop();
        uri = this.recorder.uri;
      } catch {}
    }
    if (!BACKGROUND) void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    return { uri, ms };
  }

  /** Switched off: the conversation in hand gets written. Returns that note's id, if there was one. */
  async stop(): Promise<string | null> {
    if (this.phase === 'stopping' || this.phase === 'starting') return null;
    const total = this.elapsed();
    const { uri, ms } = await this.close();
    if (uri) {
      if (ms < 3000 && !this.noteId) discardAudio(uri);
      else this.keep(uri, ms, ms < 20_000);
    }
    const id = this.noteId ? this.closeNote() : null;
    track('listening_stopped', { notes: this.written, minutes: Math.round(total / 60000), mode: this.mode });
    set({ ...OFF });
    return id;
  }

  dispose() {
    this.disposed = true;
    hideRecording();
    if (this.tick) clearInterval(this.tick);
    this.subs.forEach((off) => off());
    this.subs = [];
    roomLevel.value = 0;
    if (!BACKGROUND) void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    if (this.noteId && (this.phase === 'listening' || this.phase === 'paused')) void finishNote(this.noteId, undefined, this.mode);
  }
}

let current: Run | null = null;

function Recorder() {
  const a = useAudioRecorder(OPTIONS);
  const b = useAudioRecorder(OPTIONS);
  useEffect(() => {
    const run = new Run([a, b], useListener.getState().mode);
    current = run;
    void run.begin();
    return () => {
      if (current === run) current = null;
      run.dispose();
    };
  }, [a, b]);
  return null;
}

/**
 * Mounted once at the root. The recorder exists only while listening is on. At launch it finishes
 * any note the last run left half done (and tries failed ones again), and turns listening back on
 * if it was on. Each time the app comes back to the front, failed or stuck notes get another try.
 */
export function ListenerHost() {
  const run = useListener((s) => s.run);
  useEffect(() => {
    let live = true;
    // Notes and settings are read back from the phone asynchronously: wait for them before deciding anything.
    void storesReady().then(() => {
      if (!live) return;
      resumeUnfinished(null);
      const { alwaysOn, consent } = useSettings.getState();
      if (alwaysOn && consent) void startListening({ quiet: true });
    });
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') retryStuck(useListener.getState().openNote);
    });
    // Pause, Resume and Stop on the lock screen and in the Dynamic Island.
    const offActions = onRecordingAction((action) => {
      if (action === 'pause') pauseListening();
      // From the lock screen: no alert nobody can see; if iOS refuses, the card says to open Tentey.
      else if (action === 'resume') void current?.resume(true);
      else void stopListening();
    });
    return () => {
      live = false;
      app.remove();
      offActions();
    };
  }, []);
  return run ? <Recorder key={run} /> : null;
}

export const listeningAvailable = () => Platform.OS !== 'web' && cloudAvailable();
export const listensBehindOtherApps = BACKGROUND;

let nextRun = 1;

export async function micPermission(ask: boolean): Promise<'granted' | 'denied' | 'undetermined'> {
  if (Platform.OS === 'web') return 'denied';
  try {
    const r = ask ? await AudioModule.requestRecordingPermissionsAsync() : await AudioModule.getRecordingPermissionsAsync();
    return r.granted ? 'granted' : r.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'denied';
  }
}

/**
 * Turns listening on, asking for what's still needed. False when it didn't start.
 * `mode: 'note'` records one voice note until Stop; the default listens all day.
 */
export async function startListening(opts: { quiet?: boolean; mode?: ListenMode } = {}): Promise<boolean> {
  const mode = opts.mode ?? 'always';
  if (useListener.getState().run) return true;
  if (!listeningAvailable()) {
    if (!opts.quiet) alert('Listening isn’t available here', 'It needs the iPhone app with Tentey’s server set up.');
    return false;
  }
  if (!useSettings.getState().consent) return false;
  const mic = await micPermission(!opts.quiet);
  if (mic !== 'granted') {
    if (!opts.quiet)
      alert('Tentey needs the microphone', 'Turn on Microphone for Tentey in Settings so it can take notes for you.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => void Linking.openSettings() },
      ]);
    return false;
  }
  if (useListener.getState().run) return true;
  set({ ...OFF, run: nextRun++, phase: 'starting', mode, title: recordingTitle(mode) });
  // Only all-day listening comes back on by itself at the next launch.
  useSettings.getState().set({ alwaysOn: mode === 'always' });
  if (!opts.quiet) haptics.success();
  track('listening_started', { auto: Boolean(opts.quiet), mode });
  return true;
}

/** Stops recording. The note in hand is written; its id comes back (a voice note always has one). */
export async function stopListening(): Promise<string | null> {
  useSettings.getState().set({ alwaysOn: false });
  const id = (await current?.stop()) ?? null;
  set({ ...OFF });
  return id;
}

/**
 * The one way the screens start recording: asks once to let people know (the only thing Tentey
 * needs before it records), then starts. True when it's recording.
 */
export function record(mode: ListenMode = 'note'): Promise<boolean> {
  if (useSettings.getState().consent) return startListening({ mode });
  return new Promise((resolve) =>
    alert('Before Tentey listens', 'Let people know you’re taking notes. Some places require everyone’s consent to record. Audio is deleted once your notes are written.', [
      { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
      {
        text: 'I’ll let them know',
        onPress: () => {
          useSettings.getState().set({ consent: true });
          void startListening({ mode }).then(resolve);
        },
      },
    ]),
  );
}

export const pauseListening = () => current?.pause();
export const resumeListening = () => void current?.resume();

/** "12:34", "1:02:03". */
export function listenClock(total: number): string {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}`;
}
