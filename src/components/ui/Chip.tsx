import type { LucideIcon } from '@/components/ui/icons';
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { useTheme } from '@/theme/ThemeProvider';
import { SPRING_SWAP } from '@/theme/motion';
import { radius } from '@/theme/tokens';

import { PressableScale } from './PressableScale';

/** Selectable pill. Fill cross-fades on selection; text weight stays put. */
export function Chip({
  label,
  selected,
  onPress,
  icon: Icon,
  size = 'md',
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: LucideIcon;
  size?: 'md' | 'sm';
}) {
  const { colors } = useTheme();
  const v = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    v.value = withSpring(selected ? 1 : 0, SPRING_SWAP);
  }, [selected, v]);
  const bg = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(v.value, [0, 1], [colors.surface2, colors.accent]),
    borderColor: interpolateColor(v.value, [0, 1], [colors.border, colors.accentEdge]),
  }));
  const fg = useAnimatedStyle(() => ({ color: interpolateColor(v.value, [0, 1], [colors.text, colors.onAccent]) }));
  return (
    <PressableScale
      haptic="tick"
      onPress={onPress}
      // A 38-point chip, with room above and below to reach the 44-point touch size.
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: !!selected }}
      accessibilityLabel={label}
    >
      <Animated.View style={[styles.chip, size === 'sm' && styles.sm, bg]}>
        {Icon ? <Icon size={15} color={selected ? colors.onAccent : colors.textSecondary} strokeWidth={1.8} /> : null}
        <Animated.Text style={[styles.label, size === 'sm' && styles.labelSm, fg]}>{label}</Animated.Text>
      </Animated.View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sm: { height: 32, paddingHorizontal: 12 },
  label: { fontSize: 15, fontWeight: '500', letterSpacing: -0.1 },
  labelSm: { fontSize: 13 },
});
