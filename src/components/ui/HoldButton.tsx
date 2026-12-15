import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { haptics } from '@/theme/haptics';
import { useTheme } from '@/theme/ThemeProvider';

import { T } from './Text';

type Props = {
  label: string;
  /** What it says while held. */
  holding?: string;
  onDone: () => void;
  /** How long to hold, in ms. */
  ms?: number;
  tone?: 'danger' | 'ink';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * A button you press and hold until it fills, for things that can't be undone. Letting go early
 * drains it back. Ticks as it fills and thuds when it completes.
 */
export function HoldButton({ label, holding = 'Keep holding', onDone, ms = 1800, tone = 'danger', disabled, style }: Props) {
  const { colors } = useTheme();
  const fill = useSharedValue(0);
  const [held, setHeld] = useState(false);
  const ticks = useRef<ReturnType<typeof setInterval> | null>(null);
  const ink = tone === 'danger' ? colors.danger : colors.accent;

  const stopTicks = () => {
    if (ticks.current) clearInterval(ticks.current);
    ticks.current = null;
  };
  const finish = () => {
    stopTicks();
    setHeld(false);
    haptics.thud();
    onDone();
  };

  const start = () => {
    if (disabled) return;
    setHeld(true);
    haptics.lift();
    ticks.current = setInterval(() => haptics.tick(), ms / 6);
    fill.value = withTiming(1, { duration: ms * (1 - fill.value), easing: Easing.linear }, (ok) => {
      if (ok) runOnJS(finish)();
    });
  };
  const release = () => {
    if (fill.value >= 1) return;
    stopTicks();
    setHeld(false);
    cancelAnimation(fill);
    fill.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) });
  };

  const bar = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));

  return (
    <Pressable
      onPressIn={start}
      onPressOut={release}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Press and hold until it fills"
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={() => onDone()}
      style={[styles.wrap, { borderColor: ink, opacity: disabled ? 0.4 : 1 }, style]}
    >
      <View style={[StyleSheet.absoluteFill, { backgroundColor: tone === 'danger' ? colors.dangerSoft : colors.surface }]} />
      <Animated.View style={[styles.fill, { backgroundColor: ink }, bar]} />
      <T variant="callout" weight="600" style={{ color: held ? colors.onAccent : ink}}>
        {held ? holding : label}
      </T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { height: 56, borderRadius: 28, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
});
