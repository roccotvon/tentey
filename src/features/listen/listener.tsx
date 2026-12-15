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
import { Alert, AppState, Linking, Platform, type AppStateStatus } from 'react-native';
import { makeMutable, withTiming } from 'react-native-reanimated';
import { create } from 'zustand';

import { track } from '@/lib/analytics';
import { cloudAvailable } from '@/services/cloud';
import { useSettings } from '@/state/settings';
import { haptics } from '@/theme/haptics';

import { recordingPaused } from '@/services/notify';

import { hideRecording, showRecording, updateRecording } from './liveActivity';
import { addSegment, deleteNote, discardAudio, finishNote, resumeUnfinished, startNote, trailingWordless } from './pipeline';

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
 * (a phone call, Siri, another app recording). When Tentey comes back to the front it checks the
 * recorder is really running and picks it back up by itself.
 */

const BACKGROUND = Platform.OS === 'ios';
/** One segment: about 0.7 MB at 32 kbps, well inside the server's upload limit. */
const SEGMENT_MS = 180_000;
const POLL_MS = 250;
/** Louder than this (dBFS) is someone talking, or near enough. Low on purpose: a wrong "quiet" loses audio. */
const VOICE_DB = -50;
/** This many quiet segments in a row (six minutes) and the conversation is over. */
const QUIET_SPLIT = 2;
const KEEP_AWAKE_TAG = 'again-listening';

const MODE = {
  allowsRecording: true,
  playsInSilentMode: true,
  interruptionMode: 'mixWithOthers' as const,
  ...(BACKGROUND ? { allowsBackgroundRecording: true } : {}),
};

/**
 * Clear speech matters more than small files: 24 kHz mono AAC at 64 kbps keeps the consonants that
 * tell names and numbers apart, even across a table. Three minutes is about 1.4 MB (the server takes 4).
 */
const OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 24000,
  numberOfChannels: 1,
  bitRate: 64000,
  isMeteringEnabled: true,
  directory: 'document',
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.HIGH, sampleRate: 24000 },
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac', sampleRate: 24000 },
  web: { mimeType: 'audio/webm', bitsPerSecond: 64000 },
};

export type ListenPhase = 'off' | 'starting' | 'listening' | 'paused' | 'stopping';

type State = {
  /** 0 when off; otherwise this run's number (the recorder exists while it's set). */
  run: number;
  phase: ListenPhase;
  /** Seconds heard this run. */
  seconds: number;
  /** Paused by the phone (iOS took the mic), not by them. */
  interrupted: boolean;
  /** Notes written this run. */
  notes: number;
  /** The note being heard right now, if anyone is talking. */
  openNote: string | null;
};

const OFF: State = { run: 0, phase: 'off', seconds: 0, interrupted: false, notes: 0, openNote: null };

export const useListener = create<State>()(() => ({ ...OFF }));
const set = (s: Partial<State>) => useListener.setState(s);

/** The room's voice level, 0..1, for the orb. */
export const roomLevel = makeMutable(0);
const toLevel = (db: number | undefined) => (db === undefined ? 0 : Math.min(1, Math.max(0, (db + 55) / 45)));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Mic = ReturnType<typeof useAudioRecorder>;

class Run {
  private noteId: string | null = null;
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
  private tick: ReturnType<typeof setInterval> | null = null;
  private subs: (() => void)[] = [];

  constructor(private readonly recorder: Mic) {}

  private elapsed() {
    return this.acc + (this.runStart ? Date.now() - this.runStart : 0);
  }
  private segmentMs() {
    return this.segAcc + (this.segStart ? Date.now() - this.segStart : 0);
  }
  private go(p: ListenPhase, interrupted = false) {
    this.phase = p;
    set({ phase: p, interrupted });
    // The lock-screen card follows along: a running timer while listening, "Paused" otherwise.
    if (p === 'listening') showRecording({ startedAt: Date.now() - this.elapsed(), paused: false, notes: this.written });
    else if (p === 'paused') updateRecording({ paused: true });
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
      Alert.alert('Couldn’t start listening', 'Something else may be using the microphone. Try again in a moment.');
      useSettings.getState().set({ alwaysOn: false });
      set({ ...OFF });
      return;
    }
    if (this.disposed) return;
    if (!BACKGROUND) void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    this.runStart = Date.now();
    this.segStart = Date.now();
    this.go('listening');
    this.tick = setInterval(() => this.onTick(), POLL_MS);
    const app = AppState.addEventListener('change', (s) => this.onAppState(s));
    this.subs.push(() => app.remove());
  }

  private onTick() {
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
    // iOS took the microphone while we were in the background and the recorder stopped itself.
    if (!recording && !this.rotating) {
      if (AppState.currentState === 'active') void this.recover();
      else this.lostMicInBackground();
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
    const quiet = !always && this.heard >= 20 && this.voiced / this.heard < 0.02;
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
  private closeNote() {
    const id = this.noteId;
    if (!id) return;
    this.noteId = null;
    const seconds = Math.round(this.noteMs / 1000);
    this.noteMs = 0;
    this.quietRun = 0;
    void finishNote(id, seconds);
    this.written += 1;
    set({ notes: this.written, openNote: null });
    updateRecording({ notes: this.written });
  }

  /** Segments came back with no words (TV, music, wind): close the note, or drop it if it never had any. */
  private splitIfWordless() {
    const id = this.noteId;
    if (!id) return;
    const { empty, total, pending } = trailingWordless(id);
    if (pending || empty < QUIET_SPLIT) return;
    if (empty < total) return this.closeNote();
    deleteNote(id);
    this.noteId = null;
    this.noteMs = 0;
    set({ openNote: null });
  }

  private async rotate() {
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
    if (this.phase !== 'paused') return;
    try {
      if (this.needsPrepare) {
        await setAudioModeAsync(MODE);
        await this.recorder.prepareToRecordAsync(OPTIONS);
      }
      this.needsPrepare = false;
      this.recorder.record();
    } catch {
      if (this.disposed) return;
      if (quietly) this.go('paused', true);
      else Alert.alert('Couldn’t keep listening', 'Something else may be using the microphone. Try again in a moment.');
      return;
    }
    if (this.disposed) return;
    this.runStart = Date.now();
    this.segStart = Date.now();
    if (!quietly) haptics.tick();
    this.go('listening');
  }

  /** The recorder stopped under us (a call took the mic). Keep what was captured and start again. */
  private async recover() {
    if (this.rotating || this.phase !== 'listening') return;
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
    await sleep(400);
    await this.resume(true);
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
      }
    }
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

  /** Switched off: the conversation in hand gets written. */
  async stop() {
    if (this.phase === 'stopping' || this.phase === 'starting') return;
    const total = this.elapsed();
    const { uri, ms } = await this.close();
    if (uri) {
      if (ms < 3000 && !this.noteId) discardAudio(uri);
      else this.keep(uri, ms, ms < 20_000);
    }
    if (this.noteId) this.closeNote();
    track('listening_stopped', { notes: this.written, minutes: Math.round(total / 60000) });
    set({ ...OFF });
  }

  dispose() {
    this.disposed = true;
    hideRecording();
    if (this.tick) clearInterval(this.tick);
    this.subs.forEach((off) => off());
    this.subs = [];
    roomLevel.value = 0;
    if (!BACKGROUND) void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    if (this.noteId && (this.phase === 'listening' || this.phase === 'paused')) void finishNote(this.noteId);
  }
}

let current: Run | null = null;

function Recorder() {
  const recorder = useAudioRecorder(OPTIONS);
  useEffect(() => {
    const run = new Run(recorder);
    current = run;
    void run.begin();
    return () => {
      if (current === run) current = null;
      run.dispose();
    };
  }, [recorder]);
  return null;
}

/**
 * Mounted once at the root. The recorder exists only while listening is on. At launch it finishes
 * any note the last run left half done, and turns listening back on if it was on.
 */
export function ListenerHost() {
  const run = useListener((s) => s.run);
  useEffect(() => {
    resumeUnfinished(null);
    const { alwaysOn, consent } = useSettings.getState();
    if (alwaysOn && consent) void startListening({ quiet: true });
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

/** Turns listening on, asking for what's still needed. False when it didn't start. */
export async function startListening(opts: { quiet?: boolean } = {}): Promise<boolean> {
  if (useListener.getState().run) return true;
  if (!listeningAvailable()) {
    if (!opts.quiet) Alert.alert('Listening isn’t available here', 'It needs the iPhone app with Tentey’s server set up.');
    return false;
  }
  if (!useSettings.getState().consent) return false;
  const mic = await micPermission(!opts.quiet);
  if (mic !== 'granted') {
    if (!opts.quiet)
      Alert.alert('Tentey needs the microphone', 'Turn on Microphone for Tentey in Settings so it can take notes for you.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => void Linking.openSettings() },
      ]);
    return false;
  }
  if (useListener.getState().run) return true;
  set({ ...OFF, run: nextRun++, phase: 'starting' });
  useSettings.getState().set({ alwaysOn: true });
  if (!opts.quiet) haptics.success();
  track('listening_started', { auto: Boolean(opts.quiet) });
  return true;
}

export async function stopListening() {
  useSettings.getState().set({ alwaysOn: false });
  await current?.stop();
  set({ ...OFF });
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
