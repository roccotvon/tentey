import type { LiveActivity } from 'expo-widgets';

import RecordingActivity, { type RecordingProps } from '@/widgets/RecordingActivity';

/**
 * The lock-screen / Dynamic Island card that shows Tentey is recording. One at a time; any left over
 * from a run the app didn't get to close (a crash, a force quit) is ended first. Failures are
 * ignored: the card is a courtesy, recording never depends on it.
 */
let current: LiveActivity<RecordingProps> | null = null;
let last: RecordingProps | null = null;

export function showRecording(props: RecordingProps) {
  last = props;
  try {
    if (current) {
      void current.update(props).catch(() => {});
      return;
    }
    for (const old of RecordingActivity.getInstances()) void old.end('immediate').catch(() => {});
    current = RecordingActivity.start(props, 'again://home');
  } catch {
    current = null;
  }
}

export function updateRecording(patch: Partial<RecordingProps>) {
  if (!current || !last) return;
  last = { ...last, ...patch };
  void current.update(last).catch(() => {});
}

export function hideRecording() {
  const a = current;
  current = null;
  last = null;
  if (a) void a.end('immediate').catch(() => {});
}
