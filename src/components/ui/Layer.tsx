import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

type Props = {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** 0 is a quiet outlined card on the page, 1 is the standard grey card. */
  depth?: 0 | 1 | 2;
  radius?: number;
  padding?: number;
};

/** The card used across the app: soft grey on white paper, or a hairline-edged panel on black. */
export function Layer({ children, style, depth = 1, radius = 20, padding = 18 }: Props) {
  const { colors, isDark } = useTheme();
  const outlined = depth === 0;
  const surface: ViewStyle = {
    borderRadius: radius,
    borderCurve: 'continuous',
    backgroundColor: outlined ? 'transparent' : depth === 2 ? colors.surface2 : colors.surface,
    borderWidth: outlined || isDark ? StyleSheet.hairlineWidth : 0,
    borderColor: outlined ? colors.borderStrong : colors.border,
  };
  return (
    <View style={[surface, style]}>
      <View style={{ padding, flexGrow: 1 }}>{children}</View>
    </View>
  );
}
