import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { haptics } from '@/theme/haptics';
import { useTheme } from '@/theme/ThemeProvider';

import { T } from './Text';

/**
 * Press and hold to confirm something you can't take back. A dark fill
 * sweeps across while held; letting go early rewinds it.
 */
export function HoldButton({ label, onConfirm, holdMs = 900 }: { label: string; onConfirm: () => void; holdMs?: number }) {
  const { colors } = useTheme();
  const [w, setW] = useState(0);
  const p = useSharedValue(0);

  const done = () => {
    haptics.warning();
    onConfirm();
  };
  const fill = useAnimatedStyle(() => ({ width: p.value * w }));
  const ink = useAnimatedStyle(() => ({ opacity: 1 - p.value * 0.6 }));

  return (
    <Pressable
      onPressIn={() => {
        haptics.tick();
        p.value = withTiming(1, { duration: holdMs, easing: Easing.linear }, (finished) => {
          if (finished) runOnJS(done)();
        });
      }}
      onPressOut={() => {
        if (p.value < 1) p.value = withTiming(0, { duration: 200 });
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Press and hold"
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={done}
      onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}
      style={[styles.wrap, { backgroundColor: colors.surface }]}
    >
      <Animated.View style={[styles.fill, { backgroundColor: colors.surface3 }, fill]} />
      <View style={styles.center} pointerEvents="none">
        <Animated.View style={ink}>
          <T variant="subhead" weight="600" tone="secondary">
            {label}
          </T>
        </Animated.View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { height: 50, borderRadius: 25, overflow: 'hidden', alignSelf: 'center', minWidth: 210 },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
});
