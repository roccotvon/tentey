import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { PressableScale, T } from '@/components/ui';
import { addDays, dayOfMonth, todayKey, weekdayName, weekOf, type DateKey } from '@/lib/time';
import { haptics } from '@/theme/haptics';
import { EASE_OUT, SPRING_LAYOUT } from '@/theme/motion';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Monday-first week sitting straight on the page. A black pill glides to the
 * selected day; swiping moves a whole week. Today is in bold, and a small dot marks days in `marked`.
 */
export function WeekStrip({
  selected,
  onSelect,
  marked,
}: {
  selected: DateKey;
  onSelect: (d: DateKey) => void;
  /** Days that get a dot under the date (the Schedule marks days with something due). */
  marked?: Set<DateKey>;
  /** Kept for callers; unused. */
  progress?: Record<DateKey, number>;
}) {
  const { colors } = useTheme();
  const days = useMemo(() => weekOf(selected), [selected]);
  const index = days.indexOf(selected);
  const today = todayKey();
  const [w, setW] = useState(0);
  const cell = w / 7;

  const x = useSharedValue(0);
  const placed = useRef(false);
  useEffect(() => {
    if (!cell) return;
    // First layout: sit on the day at once. After that, glide between days.
    x.value = placed.current ? withSpring(index * cell, SPRING_LAYOUT) : index * cell;
    placed.current = true;
  }, [index, cell, x]);
  const tile = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  const shift = useSharedValue(0);
  const changeWeek = (dir: number) => {
    haptics.tick();
    onSelect(addDays(selected, dir * 7));
  };
  const swipe = Gesture.Pan()
    .activeOffsetX([-20, 20])
    .onUpdate((e) => {
      shift.value = e.translationX * 0.3;
    })
    .onEnd((e) => {
      if (Math.abs(e.translationX) > 60) runOnJS(changeWeek)(e.translationX < 0 ? 1 : -1);
      shift.value = withTiming(0, { duration: 180, easing: EASE_OUT });
    });
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shift.value }] }));

  return (
    <View style={styles.card}>
      <GestureDetector gesture={swipe}>
        <Animated.View style={rowStyle} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} accessibilityRole="tablist">
          {w > 0 ? <Animated.View style={[styles.tile, { width: cell - 8, left: 4, backgroundColor: colors.text }, tile]} /> : null}
          <View style={styles.row}>
            {days.map((d) => {
              const on = d === selected;
              const isToday = d === today;
              const past = d < today;
              return (
                <PressableScale
                  key={d}
                  haptic="tick"
                  onPress={() => onSelect(d)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${weekdayName(d)} ${dayOfMonth(d)}${isToday ? ', today' : ''}${marked?.has(d) ? ', something due' : ''}`}
                  style={styles.cell}
                >
                  <T variant="caption" weight="600" style={{ color: on ? colors.surface : colors.textTertiary, fontSize: 11, letterSpacing: 0.3 }}>
                    {weekdayName(d, true).toUpperCase()}
                  </T>
                  <T
                    variant="title3"
                    weight={on || isToday ? '700' : '500'}
                    style={{ color: on ? colors.surface : isToday ? colors.text : past ? colors.textTertiary : colors.textSecondary, fontVariant: ['tabular-nums'] }}
                  >
                    {dayOfMonth(d)}
                  </T>
                  <View style={[styles.mark, { backgroundColor: marked?.has(d) ? (on ? colors.surface : colors.textTertiary) : 'transparent' }]} />
                </PressableScale>
              );
            })}
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: 2 },
  row: { flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center', paddingTop: 10, paddingBottom: 6, gap: 3 },
  mark: { width: 4, height: 4, borderRadius: 2 },
  tile: { position: 'absolute', top: 0, bottom: 0, borderRadius: 22, borderCurve: 'continuous' },
});
