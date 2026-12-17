import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

import { Loader } from './Loader';
import { PressableScale, type PressableScaleProps } from './PressableScale';
import { T } from './Text';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export type ButtonProps = Omit<PressableScaleProps, 'children'> & {
  label: string;
  variant?: Variant;
  size?: 'lg' | 'md' | 'sm';
  icon?: ReactNode;
  trailing?: ReactNode;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** Large, obvious actions. Primary is the single most important thing on screen. */
export function Button({ label, variant = 'primary', size = 'lg', icon, trailing, loading, style, ...rest }: ButtonProps) {
  const { colors } = useTheme();
  const bg = {
    primary: colors.accent,
    secondary: colors.surface2,
    ghost: 'transparent',
    danger: colors.dangerSoft,
  }[variant];
  const fg = {
    primary: colors.onAccent,
    secondary: colors.text,
    ghost: colors.text,
    danger: colors.danger,
  }[variant];
  const height = size === 'lg' ? 58 : size === 'md' ? 48 : 38;
  return (
    <PressableScale
      accessibilityLabel={label}
      // The small button is 38 points: reach 44 to touch without changing how it looks.
      hitSlop={size === 'sm' ? { top: 4, bottom: 4 } : undefined}
      {...rest}
      style={[
        styles.base,
        { backgroundColor: bg, height, paddingHorizontal: size === 'sm' ? 14 : 22 },
        variant === 'primary' && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.accentEdge },
        variant === 'secondary' && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
        style,
      ]}
    >
      {loading ? (
        <Loader color={fg} size={6} />
      ) : (
        <View style={styles.row}>
          {icon}
          <T variant={size === 'sm' ? 'subhead' : 'headline'} style={{ color: fg }}>
            {label}
          </T>
          {trailing}
        </View>
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
