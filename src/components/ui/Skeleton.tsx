import { useEffect } from 'react';
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { useReducedMotionPreference } from '@/hooks/use-reduced-motion';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * A grey placeholder in the shape of what's loading, breathing softly so the screen feels alive
 * instead of empty. Reduce Motion: a still block.
 */
export function Skeleton({ width = '100%', height = 14, radius = 8, style }: { width?: DimensionValue; height?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const reduced = useReducedMotionPreference();
  const v = useSharedValue(0);
  useEffect(() => {
    if (!reduced) v.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [reduced, v]);
  const pulse = useAnimatedStyle(() => ({ opacity: 0.55 + v.value * 0.45 }));
  return <Animated.View accessibilityElementsHidden style={[{ width, height, borderRadius: radius, backgroundColor: colors.surface2 }, pulse, style]} />;
}

/** A list row placeholder: a round avatar and two lines, like a team or a note in a list. */
export function SkeletonRow() {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, { backgroundColor: colors.surface }]}>
      <Skeleton width={44} height={44} radius={22} />
      <View style={{ flex: 1, gap: 8 }}>
        <Skeleton width="55%" height={14} />
        <Skeleton width="85%" height={12} />
      </View>
    </View>
  );
}

/** Chat placeholders: bubbles on alternating sides, the way a thread looks once it loads. */
export function SkeletonChat() {
  const widths: [DimensionValue, boolean][] = [
    ['62%', false],
    ['48%', true],
    ['74%', false],
    ['40%', true],
    ['56%', false],
  ];
  return (
    <View style={{ gap: 14, paddingTop: 8 }} accessibilityLabel="Loading the conversation">
      {widths.map(([w, mine], i) => (
        <View key={i} style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 6 }}>
          {mine ? null : <Skeleton width={90} height={10} />}
          <Skeleton width={w} height={38} radius={18} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 20 },
});
