import { Pressable, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';

import { haptics } from '@/theme/haptics';
import { SPRING_SWAP } from '@/theme/motion';
import { useTheme } from '@/theme/ThemeProvider';

/** Monochrome switch. White knob on black when on (inverted in light mode). */
export function Toggle({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  const { colors } = useTheme();
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: withSpring(value ? 20 : 0, SPRING_SWAP) }] }));
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      hitSlop={8}
      onPress={() => {
        haptics.tick();
        onChange(!value);
      }}
      style={[styles.track, { backgroundColor: value ? colors.accent : colors.surface3 }]}
    >
      <Animated.View style={[styles.knob, { backgroundColor: value ? colors.onAccent : colors.textSecondary }, knob]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { width: 51, height: 31, borderRadius: 16, padding: 2, justifyContent: 'center' },
  knob: { width: 27, height: 27, borderRadius: 14 },
});
