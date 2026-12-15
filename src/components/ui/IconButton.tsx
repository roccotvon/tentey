import type { LucideIcon } from '@/components/ui/icons';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { PressableScale, type PressableScaleProps } from './PressableScale';

export type IconButtonProps = Omit<PressableScaleProps, 'children'> & {
  icon: LucideIcon;
  label: string;
  size?: number;
  variant?: 'surface' | 'plain' | 'accent';
  style?: StyleProp<ViewStyle>;
};

export function IconButton({ icon: Icon, label, size = 40, variant = 'surface', style, ...rest }: IconButtonProps) {
  const { colors } = useTheme();
  const bg = variant === 'surface' ? colors.surface2 : variant === 'accent' ? colors.accent : 'transparent';
  const fg = variant === 'accent' ? colors.onAccent : colors.text;
  return (
    <PressableScale
      accessibilityLabel={label}
      hitSlop={8}
      scaleTo={0.9}
      {...rest}
      style={[
        styles.base,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: bg },
        variant !== 'plain' && { borderWidth: StyleSheet.hairlineWidth, borderColor: variant === 'accent' ? colors.accentEdge : colors.border },
        style,
      ]}
    >
      <Icon size={Math.round(size * 0.45)} color={fg} strokeWidth={1.8} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({ base: { alignItems: 'center', justifyContent: 'center' } });
