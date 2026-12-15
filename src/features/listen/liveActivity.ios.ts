import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { addUserInteractionListener, after, widgetsDirectory, type LiveActivity } from 'expo-widgets';
import { AppState } from 'react-native';

import RecordingActivity, { type RecordingProps } from '@/widgets/RecordingActivity';

import type { RecordingAction } from './liveActivity';

/**
 * The lock-screen / Dynamic Island card that shows Tentey is recording. One at a time.
 *
 * - It starts every time recording starts or resumes. iOS only lets an app start one from the
 *   foreground, so if that fails (recording came back while Tentey was behind another app, or the
 *   card was swiped away) it's started again the moment Tentey comes back to the front.
 * - The app checks in every few minutes with a "stale after" time: if Tentey is killed mid-recording
 *   the card stops pretending and asks you to open the app, instead of a clock running forever.
 * - Stopping ends it with a frozen clock and "Writing your notes" for a minute, then it goes.
 * - Any left over from a run the app didn't close (a crash, a force quit) is ended first.
 *
 * Failures are ignored: the card is a courtesy, recording never depends on it.
 */

const LINK = 'tentey://home';
/** If the app stops checking in for this long, the card shows as stopped. */
const STALE_MS = 15 * 60_000;
/** How long the "Saved" card stays on the lock screen after Stop. */
const LINGER_MS = 60_000;

let current: LiveActivity<RecordingProps> | null = null;
let last: RecordingProps | null = null;
let markUri: string | null = null;

const staleAt = () => new Date(Date.now() + STALE_MS);

function alive(a: LiveActivity<RecordingProps> | null): boolean {
  if (!a) return false;
  try {
    const id = a.getId();
    return RecordingActivity.getInstances().some((x) => x.getId() === id);
  } catch {
    return false;
  }
}

function endAll() {
  try {
    for (const old of RecordingActivity.getInstances()) void old.end('immediate').catch(() => {});
  } catch {}
}

function start(props: RecordingProps) {
  try {
    endAll();
    current = RecordingActivity.start(props, LINK, staleAt());
  } catch {
    // Most likely Tentey is in the background, where iOS won't start one. Tried again on return.
    current = null;
  }
}

function push(props: RecordingProps) {
  const a = current;
  if (!a) return start(props);
  a.update(props, staleAt()).catch(() => {
    if (current === a) current = null;
    if (AppState.currentState === 'active' && last) start(last);
  });
}

export function showRecording(props: RecordingProps) {
  last = { ...props, mark: markUri };
  if (current && !alive(current)) current = null;
  push(last);
}

export function updateRecording(patch: Partial<RecordingProps>) {
  if (!last) return;
  last = { ...last, ...patch, mark: markUri };
  push(last);
}

/** Still recording: pushes the stale time on (and the latest state), so the card only goes stale if the app is gone. */
export function touchRecording(props?: RecordingProps) {
  if (props && last) last = { ...props, mark: markUri };
  if (!last) return;
  if (current && alive(current)) void current.update(last, staleAt()).catch(() => {});
  // The card went (swiped away, or iOS ended it): bring it back if we're in front.
  else if (AppState.currentState === 'active') start(last);
}

export function hideRecording() {
  const a = current;
  const final = last;
  current = null;
  last = null;
  // Any other card still up (one we lost track of) goes now, so nothing is left stuck on the lock screen.
  try {
    const id = a?.getId();
    for (const other of RecordingActivity.getInstances()) if (other.getId() !== id) void other.end('immediate').catch(() => {});
  } catch {}
  if (!a) return;
  if (final) {
    const now = Date.now();
    void a.end(after(new Date(now + LINGER_MS)), { ...final, ended: true, paused: true, pausedAt: final.paused && final.pausedAt ? final.pausedAt : now }).catch(() => void a.end('immediate').catch(() => {}));
  } else void a.end('immediate').catch(() => {});
}

/** Pause, Resume and Stop on the card. The buttons need iOS 17; the app has to be running (it is, while recording). */
export function onRecordingAction(handler: (action: RecordingAction) => void): () => void {
  const sub = addUserInteractionListener((e) => {
    if (e.target === 'pause' || e.target === 'resume' || e.target === 'stop') handler(e.target);
  });
  return () => sub.remove();
}

// A card left from the last run (the app was closed or crashed mid-recording) has nothing behind it now.
endAll();

// Back in front with recording on but no card (it couldn't start in the background, or it was swiped away).
AppState.addEventListener('change', (s) => {
  if (s !== 'active' || !last) return;
  if (!alive(current)) start({ ...last, mark: markUri });
});

/**
 * The real tent artwork, copied once into the app group folder the widget extension can read. Until
 * it's there (or if it can't be), the card draws the SF Symbol tent instead.
 */
async function prepareMark() {
  try {
    if (!widgetsDirectory) return;
    const dest = new File(widgetsDirectory, 'tentey-mark-v1.png');
    if (!dest.exists) {
      const asset = Asset.fromModule(require('../../widgets/tent-mark.png'));
      await asset.downloadAsync();
      if (!asset.localUri) return;
      await new File(asset.localUri).copy(dest);
    }
    markUri = dest.uri;
    if (last) updateRecording({});
  } catch {
    markUri = null;
  }
}
void prepareMark();
