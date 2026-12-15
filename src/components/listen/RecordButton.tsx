import { router } from 'expo-router';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { tabBarSpace } from '@/components/navigation/TabBar';
import { fadeIn } from '@/components/notes/Rise';
import { PressableScale, T } from '@/components/ui';
import { listenClock, record, stopListening, useListener } from '@/features/listen/listener';
import { menu } from '@/lib/dialog';
import { useTheme } from '@/theme/ThemeProvider';
import { shadow, space } from '@/theme/tokens';

import { LiveDot } from './RecordCard';

/** Stops recording; a voice note opens straight away so you watch it get written. */
export async function stopAndOpen() {
  const mode = useListener.getState().mode;
  const id = await stopListening();
  if (mode === 'note' && id) router.push(`/note/${id}`);
}

/** Start a voice note now. Long-press for all-day listening. */
function startMenu() {
  menu(
    [
      { label: 'Record a voice note', onPress: () => void record('note') },
      { label: 'Listen all day', onPress: () => void record('always') },
    ],
    'Start recording',
  );
}

/**
 * The one record control, the same on Home and Notes. Off: an ink pill with the red dot, "Record".
 * Recording: the running clock and Stop. Tap Record and talk; tap Stop and the note writes itself.
 */
export function RecordButton({ style }: { style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const phase = useListener((s) => s.phase);
  const seconds = useListener((s) => s.seconds);
  const on = phase === 'listening' || phase === 'paused';
  const busy = phase === 'starting' || phase === 'stopping';
  const paused = phase === 'paused';

  return (
    <PressableScale
      haptic={on ? 'lift' : 'tap'}
      scaleTo={0.96}
      disabled={busy}
      onPress={() => void (on ? stopAndOpen() : record('note'))}
      onLongPress={on ? undefined : startMenu}
      accessibilityRole="button"
      accessibilityLabel={on ? `Stop recording, ${listenClock(seconds)}` : 'Record a note'}
      accessibilityHint={on ? 'Tentey writes up the note' : 'Long-press to listen all day'}
      style={[styles.pill, { backgroundColor: colors.accent, opacity: busy ? 0.7 : 1 }, shadow.soft, style]}
    >
      {on ? (
        <Animated.View key="on" entering={fadeIn} style={styles.inner}>
          <LiveDot on={!paused} />
          <T variant="subhead" weight="600" style={[styles.clock, { color: colors.onAccent }]}>
            {listenClock(seconds)}
          </T>
          <View style={[styles.rule, { backgroundColor: colors.onAccent }]} />
          <View style={[styles.stop, { backgroundColor: colors.onAccent }]} />
          <T variant="subhead" weight="600" style={{ color: colors.onAccent }}>
            Stop
          </T>
        </Animated.View>
      ) : (
        <Animated.View key="off" entering={fadeIn} style={styles.inner}>
          <View style={[styles.ring, { borderColor: colors.onAccent }]}>
            <View style={[styles.dot, { backgroundColor: colors.live }]} />
          </View>
          <T variant="subhead" weight="600" style={{ color: colors.onAccent }}>
            {busy ? 'Starting…' : 'Record'}
          </T>
        </Animated.View>
      )}
    </PressableScale>
  );
}

/**
 * The record control floating above the tab bar, bottom right, so it's in reach however far down
 * the page you are. Give the page `RECORD_DOCK_SPACE` more room at the bottom.
 */
export function RecordDock() {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[styles.dock, { bottom: tabBarSpace(insets.bottom) + 12 }]}>
      <RecordButton />
    </View>
  );
}

/** Extra bottom room a page needs so its last card isn't under the dock. */
export const RECORD_DOCK_SPACE = 64;

const styles = StyleSheet.create({
  dock: { position: 'absolute', right: space.gutter, alignItems: 'flex-end' },
  pill: { height: 48, borderRadius: 24, paddingHorizontal: 18, justifyContent: 'center' },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  ring: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', opacity: 0.95 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  clock: { fontVariant: ['tabular-nums'], minWidth: 38 },
  rule: { width: StyleSheet.hairlineWidth, height: 16, opacity: 0.35, marginHorizontal: 2 },
  stop: { width: 10, height: 10, borderRadius: 2.5 },
});
