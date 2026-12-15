import { useEffect, useRef } from 'react';
import { StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';
import Animated, { interpolate, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';

import { haptics } from '@/theme/haptics';
import { useTheme } from '@/theme/ThemeProvider';

const ROW = 44;
const VISIBLE = 5;

function Item({ label, index, y }: { label: string; index: number; y: SharedValue<number> }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const d = (y.value - index * ROW) / ROW;
    return {
      opacity: interpolate(Math.abs(d), [0, 1, 2.5], [1, 0.45, 0.12], 'clamp'),
      transform: [{ perspective: 400 }, { rotateX: `${interpolate(d, [-2.5, 0, 2.5], [-60, 0, 60], 'clamp')}deg` }, { scale: interpolate(Math.abs(d), [0, 2], [1, 0.86], 'clamp') }],
    };
  });
  return (
    <Animated.Text style={[styles.item, { color: colors.text }, style]} maxFontSizeMultiplier={1.2}>
      {label}
    </Animated.Text>
  );
}

/** A snapping 3D wheel column, like the iOS time picker. Works on web too. */
export function WheelPicker({
  values,
  index,
  onChange,
  width = 80,
  label,
}: {
  values: string[];
  index: number;
  onChange: (i: number) => void;
  width?: number;
  label: string;
}) {
  const ref = useAnimatedRef<Animated.ScrollView>();
  const y = useSharedValue(index * ROW);
  const last = useRef(index);
  const onScroll = useAnimatedScrollHandler((e) => {
    y.value = e.contentOffset.y;
  });
  useEffect(() => {
    (ref.current as unknown as ScrollViewInstance | null)?.scrollTo({ y: index * ROW, animated: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.max(0, Math.min(values.length - 1, Math.round(e.nativeEvent.contentOffset.y / ROW)));
    if (i !== last.current) {
      last.current = i;
      haptics.tick();
      onChange(i);
    }
  };
  return (
    <View style={{ width, height: ROW * VISIBLE }} accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ text: values[index] }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const n = e.nativeEvent.actionName === 'increment' ? Math.min(values.length - 1, index + 1) : Math.max(0, index - 1);
        onChange(n);
        (ref.current as unknown as ScrollViewInstance | null)?.scrollTo({ y: n * ROW, animated: true });
      }}
    >
      <Animated.ScrollView
        ref={ref}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW}
        decelerationRate="fast"
        onMomentumScrollEnd={settle}
        onScrollEndDrag={settle}
        contentContainerStyle={{ paddingVertical: ROW * 2 }}
      >
        {values.map((v, i) => (
          <Item key={i} label={v} index={i} y={y} />
        ))}
      </Animated.ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  item: { height: ROW, lineHeight: ROW, textAlign: 'center', fontSize: 24, fontWeight: '500', fontVariant: ['tabular-nums'] },
});
