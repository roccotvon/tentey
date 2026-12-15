import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

import { useSettings } from '@/state/settings';

/**
 * One vocabulary of haptics for the whole app. Each maps to an intent rather
 * than a strength so feedback stays consistent.
 */
const enabled = () => Platform.OS !== 'web' && useSettings.getState().haptics;
const safe = (fn: () => Promise<void>) => {
  if (!enabled()) return;
  fn().catch(() => {});
};

export const haptics = {
  /** Any tap on a button or card. */
  tap: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Scrubbing through discrete values: pickers, snapping drags, segments. */
  tick: () => safe(() => Haptics.selectionAsync()),
  /** Something lifted: long-press, drag start. */
  lift: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** Heavy, deliberate moments: orb opening, hold completing. */
  thud: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)),
  /** Soft pulses for the living orb. */
  soft: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft)),
  success: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  error: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
