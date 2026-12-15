import { Easing, FadeIn, FadeInDown, FadeOut, ReduceMotion } from 'react-native-reanimated';

/**
 * Motion for the team screens: short and plain. Things fade in with a small rise and stop; nothing
 * zooms, springs or bounces.
 */

const out = Easing.out(Easing.cubic);

/** A popup or row arriving: 200 ms, a 10pt rise, no overshoot. */
export const rise =
  process.env.EXPO_OS === 'web'
    ? FadeInDown.duration(200).easing(out).reduceMotion(ReduceMotion.System)
    : FadeInDown.duration(200).easing(out).reduceMotion(ReduceMotion.System).withInitialValues({ opacity: 0, transform: [{ translateY: 10 }] });

/** Small things appearing in place (a reaction pill). */
export const appear = FadeIn.duration(160).easing(out).reduceMotion(ReduceMotion.System);

/** The dim behind a popup. */
export const dimIn = FadeIn.duration(160).reduceMotion(ReduceMotion.System);
export const dimOut = FadeOut.duration(120).reduceMotion(ReduceMotion.System);
