import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { useReducedMotionPreference } from '@/hooks/use-reduced-motion';

const EASE = Easing.bezier(0.45, 0, 0.55, 1);

function Dot({ v, size, color }: { v: SharedValue<number>; size: number; color: string }) {
  const style = useAnimatedStyle(() => ({
    opacity: 0.35 + v.value * 0.65,
    transform: [{ translateY: -v.value * size * 0.6 }],
  }));
  return <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }, style]} />;
}

/**
 * Tentey's loader: three dots that rise in a soft wave, like someone about to
 * speak. Replaces the system spinner everywhere. Reduce Motion: a steady glow.
 */
export function Loader({ color = '#0A0A0A', size = 7, accessibilityLabel = 'Loading' }: { color?: string; size?: number; accessibilityLabel?: string }) {
  const reduced = useReducedMotionPreference();
  const a = useSharedValue(0);
  const b = useSharedValue(0);
  const c = useSharedValue(0);

  useEffect(() => {
    const dots = [a, b, c];
    if (reduced) {
      dots.forEach((d) => (d.value = 0.6));
      return;
    }
    dots.forEach((d, i) => {
      d.value = withDelay(
        i * 140,
        withRepeat(withSequence(withTiming(1, { duration: 360, easing: EASE }), withTiming(0, { duration: 360, easing: EASE }), withTiming(0, { duration: 260 })), -1),
      );
    });
    return () => dots.forEach((d) => cancelAnimation(d));
  }, [a, b, c, reduced]);

  return (
    <View style={[styles.row, { gap: size * 0.8, height: size * 2.4 }]} accessibilityRole="progressbar" accessibilityLabel={accessibilityLabel}>
      <Dot v={a} size={size} color={color} />
      <Dot v={b} size={size} color={color} />
      <Dot v={c} size={size} color={color} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 2 },
});
