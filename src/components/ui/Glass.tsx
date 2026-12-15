import { BlurView } from 'expo-blur';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

/** Frosted surface with a hairline edge. Used sparingly: bars, overlays, HUDs. */
export function Glass({
  children,
  style,
  intensity = 40,
  border = true,
  radius = 0,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  intensity?: number;
  border?: boolean;
  radius?: number;
}) {
  const { colors, isDark } = useTheme();
  return (
    <View style={[styles.clip, { borderRadius: radius }, style]}>
      <BlurView
        intensity={intensity}
        tint={isDark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
        style={StyleSheet.absoluteFill}
      />
      {Platform.OS !== 'ios' && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? 'rgba(18,18,20,0.72)' : 'rgba(255,255,255,0.72)' }]} />
      )}
      {border && <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.edge, { borderColor: colors.borderStrong, borderRadius: radius }]} />}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  edge: { borderWidth: StyleSheet.hairlineWidth },
});
