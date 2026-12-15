import { BlurView } from 'expo-blur';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

/**
 * A quiet pane for the onboarding, paywall and alarm screens. In light it's a
 * plain white card on the grey page (selected: a crisp black outline); in dark
 * it's a frosted pane with one even hairline. No sheen, no bright rim.
 */
export function LiquidGlass({
  children,
  style,
  radius = 24,
  intensity = 30,
  strong = false,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  radius?: number;
  intensity?: number;
  /** The selected or primary element. */
  strong?: boolean;
}) {
  const { isDark } = useTheme();
  if (!isDark) {
    return (
      <View
        style={[
          {
            borderRadius: radius,
            borderCurve: 'continuous',
            backgroundColor: '#FFFFFF',
            borderWidth: strong ? 1.5 : 0,
            borderColor: '#0A0A0A',
            shadowColor: '#000',
            shadowOpacity: 0.04,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
          },
          style,
        ]}
      >
        {children}
      </View>
    );
  }
  return (
    <View style={[{ borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden', zIndex: 0 }, style]}>
      {Platform.OS === 'ios' ? <BlurView intensity={intensity} tint="dark" style={[StyleSheet.absoluteFill, styles.under]} /> : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.under,
          {
            borderRadius: radius,
            backgroundColor: Platform.OS === 'ios' ? (strong ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.045)') : strong ? '#242427' : '#161618',
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: strong ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.09)',
          },
        ]}
      />
      {children}
    </View>
  );
}

// Paint the pane beneath the content: on web, positioned layers would
// otherwise stack above static children such as icons.
const styles = StyleSheet.create({ under: { zIndex: -1 } });
