import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { LiveDot } from '@/components/listen/RecordCard';
import { Button, Skeleton, T } from '@/components/ui';
import { listenClock, stopListening, useListener } from '@/features/listen/listener';
import type { NoteStatus } from '@/domain/types';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

import { fadeIn } from './Rise';

/**
 * While Tentey writes a note up: the shape of the finished note in soft grey (summary, action
 * items, a few lines of notes) under one quiet line. No spinner; it just fills in when it's ready.
 */
export function WritingSkeleton({ status }: { status: NoteStatus }) {
  const line = status === 'transcribing' ? 'Turning the recording into text…' : 'Writing your notes…';
  return (
    <Animated.View entering={fadeIn} style={{ gap: 26 }} accessibilityLabel={line}>
      <View style={{ gap: 10 }}>
        <T variant="footnote" tone="secondary">
          {line} It takes about a minute.
        </T>
        <Skeleton width="96%" height={14} />
        <Skeleton width="88%" height={14} />
        <Skeleton width="54%" height={14} />
      </View>
      <View style={{ gap: 14 }}>
        <Skeleton width={110} height={10} />
        {[0.72, 0.6, 0.66].map((w, i) => (
          <View key={i} style={styles.todo}>
            <Skeleton width={20} height={20} radius={6} />
            <View style={{ flex: 1, gap: 7 }}>
              <Skeleton width={`${w * 100}%`} height={13} />
              <Skeleton width={64} height={10} />
            </View>
          </View>
        ))}
      </View>
      <View style={{ gap: 12 }}>
        <Skeleton width={90} height={10} />
        {[0.92, 0.8, 0.86, 0.5].map((w, i) => (
          <Skeleton key={i} width={`${w * 100}%`} height={13} />
        ))}
      </View>
    </Animated.View>
  );
}

/** On a note that's still being recorded: the live clock and Stop, so you can finish it from here. */
export function RecordingNow({ noteId }: { noteId: string }) {
  const { colors } = useTheme();
  const openNote = useListener((s) => s.openNote);
  const phase = useListener((s) => s.phase);
  const seconds = useListener((s) => s.seconds);
  const mine = openNote === noteId && (phase === 'listening' || phase === 'paused');
  return (
    <Animated.View entering={fadeIn} style={[styles.live, { backgroundColor: colors.surface }]}>
      <LiveDot on={mine && phase === 'listening'} />
      <View style={{ flex: 1, gap: 1 }}>
        <T variant="callout" weight="600">
          {mine ? (phase === 'paused' ? 'Paused' : 'Recording') : 'Still listening'}
          {mine ? `  ${listenClock(seconds)}` : ''}
        </T>
        <T variant="footnote" tone="secondary">
          Tentey writes this up when you stop.
        </T>
      </View>
      {mine ? <Button label="Stop" size="sm" onPress={() => void stopListening()} /> : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  todo: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  live: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.md },
});
