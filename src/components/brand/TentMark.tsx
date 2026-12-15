import { useEffect } from 'react';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { useTheme } from '@/theme/ThemeProvider';

/** The Tentey tent: two slightly bowed sides meeting at a rounded peak, the door cut up the middle. Drawn on a 100 x 80 grid. */
export const MARK_PATH =
  'M47.6 1.7C48.8 0.3 51.2 0.3 52.4 1.7Q77 30 99.6 60.7C100.3 61.7 99.9 63 98.8 63.4L64.6 79.3C63.8 79.7 62.9 79.3 62.7 78.4L50 26L37.3 78.4C37.1 79.3 36.2 79.7 35.4 79.3L1.2 63.4C0.1 63 -0.3 61.7 0.4 60.7Q23 30 47.6 1.7Z';

/** The mark on its own, in the ink colour (or any colour). */
export function TentMark({ size = 28, color }: { size?: number; color?: string }) {
  const { colors } = useTheme();
  return (
    <Svg width={size} height={(size * 80) / 100} viewBox="-1 -1 102 82" accessibilityLabel="Tentey">
      <Path d={MARK_PATH} fill={color ?? colors.text} />
    </Svg>
  );
}

/**
 * The mark in a rounded tile, the app icon in miniature. `live` makes it breathe slowly: Tentey is
 * listening. Nothing else in the app moves on its own.
 */
/** `soft`: a light grey tile with a dark tent, for small marks inside chats. */
export function TentTile({ size = 44, live = false, inverted = false, soft = false }: { size?: number; live?: boolean; inverted?: boolean; soft?: boolean }) {
  const { colors } = useTheme();
  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.value = live
      ? withRepeat(withSequence(withTiming(0.82, { duration: 1100, easing: Easing.inOut(Easing.quad) }), withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) })), -1)
      : withTiming(1, { duration: 200 });
  }, [live, pulse]);
  const mark = useAnimatedStyle(() => ({ opacity: pulse.value, transform: [{ scale: 0.94 + pulse.value * 0.06 }] }));
  const bg = soft ? colors.surface2 : inverted ? colors.bg : colors.text;
  const fg = soft || inverted ? colors.text : colors.bg;
  return (
    <Animated.View
      style={{ width: size, height: size, borderRadius: size * 0.28, borderCurve: 'continuous', backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}
    >
      <Animated.View style={mark}>
        <TentMark size={size * 0.56} color={fg} />
      </Animated.View>
    </Animated.View>
  );
}
