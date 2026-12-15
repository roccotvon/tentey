import { router, usePathname } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PressableScale, T } from '@/components/ui';
import { listenClock, useListener } from '@/features/listen/listener';
import { useTheme } from '@/theme/ThemeProvider';

import { LiveDot } from './RecordCard';

/** Screens that already show the recording state in full, or where a pill would get in the way. */
const HIDDEN = ['/home', '/ask'];

/**
 * A small red pill over every screen while Tentey is recording, like the iPhone's call bar:
 * you always know it's on. Tap it to go to the controls on Home.
 */
export function RecordingPill() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const phase = useListener((s) => s.phase);
  const seconds = useListener((s) => s.seconds);
  const on = phase === 'listening' || phase === 'paused';
  if (!on || HIDDEN.includes(path)) return null;
  const paused = phase === 'paused';
  return (
    <Animated.View entering={FadeInUp.duration(220)} exiting={FadeOutUp.duration(160)} pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 4 }]}>
      <PressableScale
        haptic="tick"
        onPress={() => router.navigate('/home')}
        accessibilityLabel={paused ? 'Recording paused. Open controls' : 'Recording. Open controls'}
        style={[styles.pill, { backgroundColor: colors.accent }]}
      >
        {paused ? <View style={[styles.pause, { backgroundColor: colors.onAccent }]} /> : <LiveDot />}
        <T variant="caption" weight="600" style={{ color: colors.onAccent, fontVariant: ['tabular-nums'] }}>
          {paused ? 'Paused' : `Recording ${listenClock(seconds)}`}
        </T>
      </PressableScale>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 50 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 28, paddingHorizontal: 12, borderRadius: 14 },
  pause: { width: 7, height: 7, borderRadius: 2, opacity: 0.8 },
});
