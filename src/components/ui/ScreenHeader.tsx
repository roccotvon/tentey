import { router } from 'expo-router';
import { ChevronLeft, X } from '@/components/ui/icons';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { PressableScale } from './PressableScale';
import { T } from './Text';

/** The one page title style (as on Today), so every page reads the same. */
export const screenTitle = { fontSize: 22, lineHeight: 28, fontWeight: '600', letterSpacing: -0.6 } as const;
/** The quieter line under a page title. */
export const screenSub = { fontSize: 16, lineHeight: 22, fontWeight: '400', letterSpacing: -0.2 } as const;

/**
 * Leading close (sheets, modals) or back (pushed pages), the title, then any
 * trailing actions. Every screen that isn't a tab uses this.
 */
export function ScreenHeader({
  title,
  subtitle,
  kind = 'close',
  onLeave,
  right,
}: {
  title?: string;
  subtitle?: string;
  kind?: 'close' | 'back';
  onLeave?: () => void;
  right?: ReactNode;
}) {
  const { colors } = useTheme();
  const Icon = kind === 'back' ? ChevronLeft : X;
  const leave = onLeave ?? (() => (router.canGoBack() ? router.back() : router.replace('/home')));
  return (
    <View style={styles.wrap}>
      <View style={styles.bar}>
        <PressableScale
          onPress={leave}
          haptic="tick"
          scaleTo={0.9}
          hitSlop={8}
          accessibilityLabel={kind === 'back' ? 'Back' : 'Close'}
          style={[styles.btn, { backgroundColor: colors.surface2 }]}
        >
          <Icon size={kind === 'back' ? 20 : 18} color={colors.text} strokeWidth={2.2} />
        </PressableScale>
        <View style={{ flex: 1 }} />
        {right}
      </View>
      {title ? (
        <View>
          <T style={screenTitle} accessibilityRole="header">
            {title}
          </T>
          {subtitle ? <T style={[screenSub, { color: colors.textSecondary }]}>{subtitle}</T> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  btn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
