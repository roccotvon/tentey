import type { RecordingProps } from '@/widgets/RecordingActivity';

/** Live Activities are iOS only; elsewhere these do nothing. */
export function showRecording(_props: RecordingProps) {}
export function updateRecording(_patch: Partial<RecordingProps>) {}
export function hideRecording() {}
