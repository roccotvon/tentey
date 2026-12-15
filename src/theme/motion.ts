import { Easing, FadeIn, FadeInDown, FadeInRight, FadeOut, FadeOutLeft, ReduceMotion } from "react-native-reanimated";

// Mirrors beUI's lib/ease.ts so native motion matches the web library.

export const EASE_OUT = Easing.bezier(0.16, 1, 0.3, 1);
export const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
/** Accelerating, for things that lift or fall away. */
export const EASE_IN = Easing.bezier(0.55, 0, 1, 0.45);

/** Press feedback on buttons and other tappable surfaces. */
export const SPRING_PRESS = {
  stiffness: 500,
  damping: 30,
  mass: 0.6,
  reduceMotion: ReduceMotion.System,
} as const;

/** Content swaps: label and icon slots trading places inside a control. */
export const SPRING_SWAP = {
  stiffness: 460,
  damping: 30,
  mass: 0.55,
  reduceMotion: ReduceMotion.System,
} as const;

/** Shared-layout glides: pills, indicators and panels moving between positions. */
export const SPRING_LAYOUT = {
  stiffness: 360,
  damping: 32,
  mass: 0.6,
  reduceMotion: ReduceMotion.System,
} as const;

/** Dragged handles and fills; critically damped so values never rebound off an end. */
export const SPRING_GLIDE = {
  stiffness: 700,
  damping: 50,
  mass: 0.5,
  reduceMotion: ReduceMotion.System,
} as const;

export const motion = {
  press: SPRING_PRESS,
  swap: SPRING_SWAP,
  layout: SPRING_LAYOUT,
  glide: SPRING_GLIDE,
  exit: { duration: 160, easing: EASE_OUT, reduceMotion: ReduceMotion.System },
  fade: { duration: 150, reduceMotion: ReduceMotion.System },
} as const;

// ---------------------------------------------------------------------------
// App additions. Every animated surface in the app pulls from these so the
// physics feel like one system.

/** Larger surfaces: sheets, cards expanding, the orb travelling. */
export const SPRING_SOFT = {
  stiffness: 300,
  damping: 30,
  mass: 0.8,
  reduceMotion: ReduceMotion.System,
} as const;

/** Small confirmations that should land with a little life (checks, pops). */
export const SPRING_POP = {
  stiffness: 420,
  damping: 18,
  mass: 0.7,
  reduceMotion: ReduceMotion.System,
} as const;

/** Slow, weighty settles for hero moments (orb reveal, plan generation). */
export const SPRING_HERO = {
  stiffness: 220,
  damping: 26,
  mass: 0.9,
  reduceMotion: ReduceMotion.System,
} as const;

export const DURATION = {
  instant: 120,
  fast: 200,
  base: 240,
  slow: 320,
  hero: 480,
} as const;

/** Stagger between items entering in sequence (ms). */
export const STAGGER = 45;

// ---------------------------------------------------------------------------
// Onboarding entrances. Timing with a strong ease-out, a short 10pt rise and
// no overshoot: content arrives, it doesn't bounce.


export const EASE_ENTER = Easing.bezier(0.23, 1, 0.32, 1);

/**
 * Fade up into place: a 10pt rise, no overshoot. (The web preview gets the
 * stock 25pt rise: custom start values make Reanimated's web layer pin the
 * element with position:absolute, which breaks row and grid layouts.)
 */
export const enterUp = (delay = 0) => {
  const a = FadeInDown.duration(300).delay(delay).easing(EASE_ENTER).reduceMotion(ReduceMotion.System);
  return process.env.EXPO_OS === 'web' ? a : a.withInitialValues({ opacity: 0, transform: [{ translateY: 10 }] });
};

/** A question step arriving from the right (25pt), the next one in the line. */
export const stepIn = FadeInRight.duration(280).easing(EASE_ENTER).reduceMotion(ReduceMotion.System);
export const stepOut = FadeOutLeft.duration(160).easing(EASE_IN).reduceMotion(ReduceMotion.System);
export const fadeIn = (delay = 0) => FadeIn.duration(260).delay(delay).easing(EASE_ENTER).reduceMotion(ReduceMotion.System);
export const fadeOut = FadeOut.duration(140).reduceMotion(ReduceMotion.System);
