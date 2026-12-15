import type { LucideIcon } from '@/components/ui/icons';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { ChevronRight } from '@/components/ui/icons';

import { useTheme } from '@/theme/ThemeProvider';

import { PressableScale } from './PressableScale';
import { T } from './Text';

/** Grouped list row for settings-style sheets. */
export function Row({
  icon: Icon,
  label,
  detail,
  right,
  onPress,
  last,
}: {
  icon?: LucideIcon;
  label: string;
  detail?: string;
  right?: ReactNode;
  onPress?: () => void;
  last?: boolean;
}) {
  const { colors } = useTheme();
  const body = (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      {Icon ? <Icon size={18} color={colors.textSecondary} strokeWidth={1.8} /> : null}
      <T variant="callout" style={{ flex: 1 }}>
        {label}
      </T>
      {detail ? (
        <T variant="callout" tone="tertiary" numberOfLines={1}>
          {detail}
        </T>
      ) : null}
      {right}
      {onPress && !right ? <ChevronRight size={16} color={colors.textTertiary} /> : null}
    </View>
  );
  return onPress ? (
    <PressableScale onPress={onPress} scaleTo={0.985} accessibilityLabel={detail ? `${label}, ${detail}` : label}>
      {body}
    </PressableScale>
  ) : (
    body
  );
}

/** Grouped rows. Groups rise in one after another as the sheet opens (pass index for the stagger). */
export function Group({ title, children, footer, index = 0 }: { title?: string; children: ReactNode; footer?: string; index?: number }) {
  const { colors } = useTheme();
  return (
    <Animated.View entering={FadeInDown.delay(60 + index * 45).duration(280)} style={{ gap: 8 }}>
      {title ? (
        <T variant="footnote" weight="600" tone="tertiary" style={{ paddingLeft: 4 }}>
          {title}
        </T>
      ) : null}
      <View style={[styles.group, { backgroundColor: colors.surface }]}>{children}</View>
      {footer ? (
        <T variant="caption" tone="tertiary" style={{ paddingHorizontal: 4 }}>
          {footer}
        </T>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  group: { borderRadius: 18, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 12 },
});
