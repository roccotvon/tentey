import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, ReduceMotion } from 'react-native-reanimated';

import { EASE_OUT } from '@/theme/motion';

/**
 * Tentey's entrance: a short fade and a 6pt rise, eased out, no overshoot. Under a quarter of a
 * second, and lists arrive a beat apart (capped, so a long list never makes you wait).
 */
export function rise(i = 0, after = 0) {
  const delay = Math.min(i, 6) * 30 + after;
  if (process.env.EXPO_OS === 'web') return FadeIn.duration(200).delay(delay).easing(EASE_OUT).reduceMotion(ReduceMotion.System);
  return FadeInDown.duration(220)
    .delay(delay)
    .easing(EASE_OUT)
    .reduceMotion(ReduceMotion.System)
    .withInitialValues({ opacity: 0, transform: [{ translateY: 6 }] });
}

/** A quick fade for things that swap in place (a status line, a control changing state). */
export const fadeIn = FadeIn.duration(180).easing(EASE_OUT).reduceMotion(ReduceMotion.System);
export const fadeOut = FadeOut.duration(140).reduceMotion(ReduceMotion.System);

/** Wraps a block in the entrance. `i` staggers a list. */
export function Rise({ i = 0, after = 0, children, style }: { i?: number; after?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Animated.View entering={rise(i, after)} style={style}>
      {children}
    </Animated.View>
  );
}
