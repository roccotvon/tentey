import { useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { haptics } from '@/theme/haptics';
import { SPRING_SWAP } from '@/theme/motion';
import { useTheme } from '@/theme/ThemeProvider';

import { PressableScale } from './PressableScale';
import { T } from './Text';

/** iOS-style segmented control with a gliding thumb. */
export function Segmented<V extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: { value: V; label: string }[];
  value: V;
  onChange: (v: V) => void;
  accessibilityLabel?: string;
}) {
  const { colors, isDark } = useTheme();
  const [w, setW] = useState(0);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const seg = w / options.length;
  const x = useSharedValue(0);
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (!seg) return;
    // First placement jumps; later changes glide.
    x.value = placed ? withSpring(idx * seg + 2, SPRING_SWAP) : idx * seg + 2;
    if (!placed) setPlaced(true);
  }, [idx, seg, x, placed]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}
      style={[styles.track, { backgroundColor: colors.surface2 }]}
    >
      {w ? <Animated.View style={[styles.thumb, { width: seg - 4, backgroundColor: isDark ? colors.surface3 : colors.surface }, thumb]} /> : null}
      {options.map((o) => (
        <PressableScale
          key={o.value}
          style={styles.seg}
          haptic={false}
          scaleTo={0.95}
          accessibilityRole="radio"
          accessibilityState={{ selected: o.value === value }}
          accessibilityLabel={o.label}
          onPress={() => {
            if (o.value !== value) haptics.tick();
            onChange(o.value);
          }}
        >
          <T variant="subhead" tone={o.value === value ? 'primary' : 'secondary'}>
            {o.label}
          </T>
        </PressableScale>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', height: 38, borderRadius: 12, padding: 0 },
  thumb: { position: 'absolute', top: 2, bottom: 2, borderRadius: 10 },
  seg: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
