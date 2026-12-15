import { WifiOff } from '@/components/ui/icons';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { T } from '@/components/ui';
import { useOnline } from '@/lib/online';
import { useTheme } from '@/theme/ThemeProvider';
import { layout } from '@/theme/tokens';

/**
 * Floats above the tab bar while there's no connection. The day and alarms keep working from the
 * phone; notes get written and Ask answers until it's back.
 */
export function OfflinePill() {
  const online = useOnline();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  if (online) return null;
  return (
    <View pointerEvents="none" style={[styles.wrap, { bottom: Math.max(insets.bottom - 8, 14) + layout.tabBarHeight + 10 }]}>
      <Animated.View
        entering={FadeInDown.duration(220)}
        exiting={FadeOutDown.duration(160)}
        accessibilityRole="alert"
        accessibilityLabel="You’re offline. Your notes are still here. Tentey needs a connection to write new ones."
        style={[styles.pill, { backgroundColor: colors.accent }]}
      >
        <WifiOff size={14} color={colors.onAccent} strokeWidth={2.2} />
        <T variant="footnote" weight="600" style={{ color: colors.onAccent }}>
          Offline. New notes wait till you’re back.
        </T>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, height: 34, borderRadius: 17 },
});
