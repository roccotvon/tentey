import { StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';
import Animated, { Easing, withTiming, type EntryExitAnimationFunction } from 'react-native-reanimated';

import { useReducedMotionPreference } from '@/hooks/use-reduced-motion';

import { T } from './Text';

type TextProps = React.ComponentProps<typeof T>;

type Dir = 'up' | 'down';

const ease = Easing.bezier(0.16, 1, 0.3, 1);

/** New character slides in from below ('up') or above ('down'); the old one leaves the other way. */
function enter(dir: Dir, d: number): EntryExitAnimationFunction {
  return () => {
    'worklet';
    return {
      initialValues: { opacity: 0, transform: [{ translateY: dir === 'up' ? d : -d }] },
      animations: {
        opacity: withTiming(1, { duration: 200 }),
        transform: [{ translateY: withTiming(0, { duration: 340, easing: ease }) }],
      },
    };
  };
}
function exit(dir: Dir, d: number): EntryExitAnimationFunction {
  return () => {
    'worklet';
    return {
      initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
      animations: {
        opacity: withTiming(0, { duration: 160 }),
        transform: [{ translateY: withTiming(dir === 'up' ? -d : d, { duration: 300, easing: ease }) }],
      },
    };
  };
}

/**
 * Text whose characters roll when they change, like a split-flap counter.
 * Only the characters that changed move. Use with tabular numbers.
 */
export function RollingText({
  text,
  direction = 'up',
  distance = 22,
  variant,
  style,
  accessibilityLabel,
}: {
  text: string;
  direction?: Dir;
  /** How far a character travels, in points. About half the line height reads well. */
  distance?: number;
  variant?: TextProps['variant'];
  style?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
}) {
  const reduced = useReducedMotionPreference();
  return (
    <View style={styles.row} accessible accessibilityRole="text" accessibilityLabel={accessibilityLabel ?? text}>
      {text.split('').map((ch, i) => (
        <View key={i} style={styles.slot} importantForAccessibility="no-hide-descendants">
          {/* Invisible sizer keeps the slot's width while characters swap. */}
          <T variant={variant} style={[style, styles.ghost]}>
            {ch === ' ' ? ' ' : ch}
          </T>
          <Animated.View
            key={ch}
            style={StyleSheet.absoluteFill}
            entering={reduced ? undefined : enter(direction, distance)}
            exiting={reduced ? undefined : exit(direction, distance)}
          >
            <T variant={variant} style={style}>
              {ch === ' ' ? ' ' : ch}
            </T>
          </Animated.View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  slot: { overflow: 'hidden' },
  ghost: { opacity: 0 },
});
