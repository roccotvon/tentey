import { useEffect } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { TentTile } from '@/components/brand/TentMark';
import { PressableScale, T, Toggle } from '@/components/ui';
import { Pause, Play } from '@/components/ui/icons';
import { listenClock, listensBehindOtherApps, pauseListening, resumeListening, startListening, stopListening, useListener } from '@/features/listen/listener';
import { useSettings } from '@/state/settings';
import { useTheme } from '@/theme/ThemeProvider';

/** The red recording dot, softly pulsing. */
export function LiveDot({ on = true }: { on?: boolean }) {
  const { colors } = useTheme();
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = on ? withRepeat(withTiming(0.35, { duration: 900 }), -1, true) : withTiming(1);
  }, [on, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[styles.dot, { backgroundColor: on ? colors.live : colors.textTertiary }, style]} />;
}

/**
 * The top of Home: one switch for Tentey. On, it listens in the background and writes up every
 * conversation it hears; the clock shows how long it's been on.
 */
export function RecordCard() {
  const { colors } = useTheme();
  const phase = useListener((s) => s.phase);
  const seconds = useListener((s) => s.seconds);
  const interrupted = useListener((s) => s.interrupted);
  const openNote = useListener((s) => s.openNote);
  const consent = useSettings((s) => s.consent);
  const on = phase === 'listening' || phase === 'paused' || phase === 'starting';
  const paused = phase === 'paused';

  const title = !on ? 'Take notes' : paused ? (interrupted ? 'Paused by a call' : 'Paused') : openNote ? 'Capturing a conversation' : 'Listening';
  const sub = !on
    ? 'Tentey listens in the background and writes up every meeting.'
    : paused
      ? interrupted
        ? 'Another app took the mic. Resume when you’re ready.'
        : 'Nothing is recorded until you resume.'
      : listensBehindOtherApps
        ? 'Lock your phone or switch apps. Tentey keeps going.'
        : 'Keep Tentey open while it listens.';

  const toggle = async (next: boolean) => {
    if (!next) return stopListening();
    if (!consent) {
      // Asked once, the first time they turn it on: the only thing Tentey needs before recording.
      return Alert.alert(
        'Before Tentey listens',
        'Let people know you’re taking notes. Some places require everyone’s consent to record. Audio is deleted once your notes are written.',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'I’ll let them know', onPress: () => (useSettings.getState().set({ consent: true }), void startListening()) },
        ],
      );
    }
    await startListening();
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.surface }]}>
      <View style={styles.row}>
        <TentTile size={42} live={on && !paused} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.titleRow}>
            {on ? <LiveDot on={!paused} /> : null}
            <T variant="headline" numberOfLines={1} style={{ flexShrink: 1 }}>
              {title}
            </T>
          </View>
          <T variant="footnote" tone="secondary" numberOfLines={2}>
            {sub}
          </T>
        </View>
        <Toggle value={on} onChange={(v) => void toggle(v)} label="Take notes" />
      </View>
      {on ? (
        <View style={[styles.bar, { borderTopColor: colors.border }]}>
          <T variant="mono" tone="secondary">
            {listenClock(seconds)}
          </T>
          <PressableScale haptic="tick" onPress={paused ? resumeListening : pauseListening} style={styles.pause} accessibilityLabel={paused ? 'Resume' : 'Pause'}>
            {paused ? <Play size={14} color={colors.text} /> : <Pause size={14} color={colors.text} />}
            <T variant="subhead">{paused ? 'Resume' : 'Pause'}</T>
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, borderCurve: 'continuous', padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  pause: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4, paddingVertical: 2 },
});
