import type { RecordingProps } from '@/widgets/RecordingActivity';

/** What the buttons on the lock-screen card ask for. */
export type RecordingAction = 'pause' | 'resume' | 'stop';

/** Live Activities are iOS only; elsewhere these do nothing. */
export function showRecording(_props: RecordingProps) {}
export function updateRecording(_patch: Partial<RecordingProps>) {}
export function touchRecording(_props?: RecordingProps) {}
export function hideRecording() {}
export function onRecordingAction(_handler: (action: RecordingAction) => void): () => void {
  return () => {};
}
