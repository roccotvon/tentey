import { router } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { TentTile } from '@/components/brand/TentMark';
import { fadeIn } from '@/components/notes/Rise';
import { Button, PressableScale, T, Toggle } from '@/components/ui';
import { Pause, Play, Square } from '@/components/ui/icons';
import { listenClock, listensBehindOtherApps, pauseListening, record, resumeListening, stopListening, useListener } from '@/features/listen/listener';
import { useReducedMotionPreference } from '@/hooks/use-reduced-motion';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

/** The red recording dot, breathing slowly while it records; grey and still when paused. */
export function LiveDot({ on = true, size = 8 }: { on?: boolean; size?: number }) {
  const { colors } = useTheme();
  const reduced = useReducedMotionPreference();
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = on && !reduced ? withRepeat(withTiming(0.45, { duration: 1400, easing: Easing.inOut(Easing.quad) }), -1, true) : withTiming(1, { duration: 160 });
  }, [on, reduced, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: on ? colors.live : colors.textTertiary }, style]} />;
}

/** Stops recording; a voice note opens straight away so you watch it get written. */
export async function stopAndOpen() {
  const mode = useListener.getState().mode;
  const id = await stopListening();
  if (mode === 'note' && id) router.push(`/note/${id}`);
}

/**
 * The top of Home. Off: Record for one note, and a switch for listening all day.
 * Recording: what's being recorded, the running clock, Pause and Stop.
 */
export function RecordCard() {
  const { colors } = useTheme();
  const phase = useListener((s) => s.phase);
  const mode = useListener((s) => s.mode);
  const title = useListener((s) => s.title);
  const seconds = useListener((s) => s.seconds);
  const interrupted = useListener((s) => s.interrupted);
  const openNote = useListener((s) => s.openNote);
  const notes = useListener((s) => s.notes);
  const on = phase !== 'off';
  const paused = phase === 'paused';

  if (!on) {
    return (
      <View style={[styles.card, { backgroundColor: colors.surface, paddingVertical: 6 }]}>
        <View style={[styles.row, styles.line, { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }]}>
          <TentTile size={32} />
          <T variant="callout" weight="600" style={{ flex: 1 }}>
            Take notes
          </T>
          <Button label="Record" size="sm" onPress={() => void record('note')} />
        </View>
        <View style={[styles.row, styles.line]}>
          <T variant="callout" style={{ flex: 1 }}>
            Listen all day
          </T>
          <Toggle value={false} onChange={(v) => void (v && record('always'))} label="Listen all day" />
        </View>
      </View>
    );
  }

  const eyebrow = paused ? (interrupted ? 'Paused by a call' : 'Paused') : mode === 'note' ? 'Recording a note' : openNote ? 'Hearing a conversation' : 'Listening all day';
  const sub = paused
    ? interrupted
      ? 'Another app took the microphone. Resume when you’re ready.'
      : 'Nothing is recorded until you resume.'
    : mode === 'always' && notes
      ? `${notes} ${notes === 1 ? 'note' : 'notes'} written so far.`
      : listensBehindOtherApps
        ? 'Lock your phone or switch apps. Tentey keeps going.'
        : 'Keep Tentey open while it records.';

  return (
    <Animated.View entering={fadeIn} style={[styles.card, { backgroundColor: colors.surface, gap: 14 }]}>
      <View style={styles.row}>
        <TentTile size={40} live={!paused} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.eyebrow}>
            <LiveDot on={!paused} size={7} />
            <T variant="caption" tone="secondary" numberOfLines={1}>
              {eyebrow}
            </T>
          </View>
          <T variant="headline" numberOfLines={1}>
            {title || 'Taking notes'}
          </T>
        </View>
        {mode === 'always' ? <Toggle value onChange={(v) => void (!v && stopListening())} label="Listen all day" /> : null}
      </View>
      <View style={[styles.bar, { borderTopColor: colors.border }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <T variant="title2" style={{ fontVariant: ['tabular-nums'], color: paused ? colors.textSecondary : colors.text }}>
            {listenClock(seconds)}
          </T>
          <T variant="footnote" tone="secondary" numberOfLines={2}>
            {sub}
          </T>
        </View>
        <PressableScale
          haptic="tick"
          onPress={paused ? resumeListening : pauseListening}
          disabled={phase !== 'listening' && phase !== 'paused'}
          accessibilityLabel={paused ? 'Resume' : 'Pause'}
          style={[styles.pause, { backgroundColor: colors.surface2 }]}
        >
          {paused ? <Play size={15} color={colors.text} strokeWidth={2} /> : <Pause size={15} color={colors.text} strokeWidth={2} />}
          <T variant="subhead" weight="600">
            {paused ? 'Resume' : 'Pause'}
          </T>
        </PressableScale>
        <PressableScale
          haptic="lift"
          onPress={() => void stopAndOpen()}
          disabled={phase !== 'listening' && phase !== 'paused'}
          accessibilityLabel="Stop recording"
          style={[styles.pause, { backgroundColor: colors.accent }]}
        >
          <Square size={13} color={colors.onAccent} fill={colors.onAccent} strokeWidth={2} />
          <T variant="subhead" weight="600" style={{ color: colors.onAccent }}>
            Stop
          </T>
        </PressableScale>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderCurve: 'continuous', padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  line: { minHeight: 52, paddingVertical: 8 },
  eyebrow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  pause: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 40, paddingHorizontal: 14, borderRadius: 20 },
});
