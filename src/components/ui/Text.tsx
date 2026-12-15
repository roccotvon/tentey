import { Text as RNText, StyleSheet, type TextProps, type TextStyle } from 'react-native';

import { fontFor, isGeistFamily, isMonoFamily, isSerifFamily, isTextSerifFamily, textSerifFor } from '@/theme/fonts';
import { useTheme } from '@/theme/ThemeProvider';
import { type as typeScale, type TypeVariant } from '@/theme/tokens';

export type Tone = 'primary' | 'secondary' | 'tertiary' | 'inverse' | 'accent' | 'onAccent' | 'danger';

export type TProps = TextProps & {
  variant?: TypeVariant;
  tone?: Tone;
  align?: 'left' | 'center' | 'right';
  weight?: '400' | '500' | '600' | '700';
};

export function useToneColor(tone: Tone) {
  const { colors } = useTheme();
  return {
    primary: colors.text,
    secondary: colors.textSecondary,
    tertiary: colors.textTertiary,
    inverse: colors.textInverse,
    accent: colors.accent,
    onAccent: colors.onAccent,
    danger: colors.danger,
  }[tone];
}

/** Typography primitive. Always use a scale variant rather than raw sizes. */
export function T({ variant = 'body', tone = 'primary', align, weight, style, ...rest }: TProps) {
  const color = useToneColor(tone);
  const flat: TextStyle = StyleSheet.flatten([typeScale[variant], { color }, align && { textAlign: align }, weight && { fontWeight: weight }, style]) ?? {};
  // Keep every text in Geist: re-pick the file for the final weight (a style override may change it).
  const family = isSerifFamily(flat.fontFamily)
    ? flat.fontFamily
    : isTextSerifFamily(flat.fontFamily)
      ? textSerifFor(flat.fontWeight, flat.fontStyle === 'italic')
      : !flat.fontFamily || isGeistFamily(flat.fontFamily) ? fontFor(flat.fontWeight, isMonoFamily(flat.fontFamily)) : flat.fontFamily;
  return <RNText maxFontSizeMultiplier={1.6} {...rest} style={[flat, { fontFamily: family }]} />;
}
