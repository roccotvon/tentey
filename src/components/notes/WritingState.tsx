import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming, type SharedValue } from 'react-native-reanimated';

import { LiveDot } from '@/components/listen/RecordCard';
import { Button, T } from '@/components/ui';
import { listenClock, stopListening, useListener } from '@/features/listen/listener';
import type { NoteStatus } from '@/domain/types';
import { useTheme } from '@/theme/ThemeProvider';
import { EASE_OUT } from '@/theme/motion';
import { radius } from '@/theme/tokens';

import { fadeIn } from './Rise';
import { Rich } from './Rich';

/** A light that passes along the words, left to right, over and over: Tentey is working. */
function Shimmer({ text }: { text: string }) {
  const reduced = useReducedMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (!reduced) p.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.linear }), -1, false);
  }, [reduced, p]);
  const chars = [...text];
  return (
    <View style={styles.shimmer} accessible accessibilityLabel={text}>
      {chars.map((c, i) => (
        <ShimmerChar key={i} c={c} i={i} n={chars.length} p={p} still={reduced} />
      ))}
    </View>
  );
}

function ShimmerChar({ c, i, n, p, still }: { c: string; i: number; n: number; p: SharedValue<number>; still: boolean }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    if (still) return { opacity: 0.7 };
    // The light is 8 letters wide and starts off the left edge.
    const d = Math.abs(p.value * (n + 16) - 8 - i);
    return { opacity: 0.38 + 0.62 * Math.max(0, 1 - d / 5) };
  });
  return (
    <Animated.Text style={[styles.char, { color: colors.text }, style]} accessibilityElementsHidden>
      {c}
    </Animated.Text>
  );
}

/** A line of the note being written: drawn left to right in its turn, then breathing softly. */
function DrawnLine({ width, height = 13, at, r = 7 }: { width: `${number}%` | number; height?: number; at: number; r?: number }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const draw = useSharedValue(reduced ? 1 : 0);
  const glow = useSharedValue(1);
  useEffect(() => {
    if (reduced) return;
    draw.value = withDelay(at, withTiming(1, { duration: 520, easing: EASE_OUT, reduceMotion: ReduceMotion.System }));
    glow.value = withDelay(at + 520, withRepeat(withSequence(withTiming(0.55, { duration: 900 }), withTiming(1, { duration: 900 })), -1, false));
  }, [reduced, at, draw, glow]);
  const style = useAnimatedStyle(() => ({ opacity: glow.value * (0.4 + 0.6 * draw.value), transform: [{ scaleX: draw.value }] }));
  return <Animated.View accessibilityElementsHidden style={[{ width, height, borderRadius: r, backgroundColor: colors.surface2, transformOrigin: 'left' }, style]} />;
}

const STEP = 230;

/**
 * While Tentey writes a note up: a shimmering line saying what it's doing, and the note's shape
 * drawing itself in, line after line, the way it will read when it's done.
 */
export function WritingSkeleton({ status }: { status: NoteStatus }) {
  const line = status === 'transcribing' ? 'Listening back to your recording' : 'Writing your notes';
  let k = 0;
  const next = () => (k++) * STEP;
  return (
    <Animated.View entering={fadeIn} style={{ gap: 26 }} accessibilityLabel={`${line}…`}>
      <View style={{ gap: 12 }}>
        <View style={{ gap: 2 }}>
          <Shimmer text={line} />
          <T variant="caption" tone="tertiary">
            Usually under a minute. You can leave; it keeps going.
          </T>
        </View>
        <DrawnLine width="96%" at={next()} />
        <DrawnLine width="88%" at={next()} />
        <DrawnLine width="54%" at={next()} />
      </View>
      <View style={{ gap: 14 }}>
        <DrawnLine width={110} height={10} at={next()} />
        {[0.72, 0.6, 0.66].map((w, i) => (
          <View key={i} style={styles.todo}>
            <DrawnLine width={20} height={20} r={6} at={k * STEP} />
            <View style={{ flex: 1, gap: 7 }}>
              <DrawnLine width={`${w * 100}%`} at={next()} />
            </View>
          </View>
        ))}
      </View>
      <View style={{ gap: 12 }}>
        <DrawnLine width={90} height={10} at={next()} />
        {[0.92, 0.8, 0.86, 0.5].map((w, i) => (
          <DrawnLine key={i} width={`${w * 100}%`} at={next()} />
        ))}
      </View>
    </Animated.View>
  );
}

/**
 * True for a note you watched Tentey finish: it was being written when you opened it and is done
 * now. The finished note then writes itself in instead of appearing all at once.
 */
export function useJustWritten(status: NoteStatus | undefined): boolean {
  const was = useRef(status);
  const [yes, setYes] = useState(false);
  useEffect(() => {
    if ((was.current === 'transcribing' || was.current === 'writing') && status === 'ready') setYes(true);
    was.current = status;
  }, [status]);
  return yes;
}

/** How long the summary takes to type itself out (fast for long ones, never over ~1.4 s). */
export const typingMs = (text: string) => Math.min(1_400, Math.max(500, text.length * 6));

/** The summary, typed out a few words at a time, like Tentey writing it as you watch. */
export function TypeIn({ text, variant = 'prose' }: { text: string; variant?: 'prose' }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? text.length : 0);
  useEffect(() => {
    if (reduced) return setShown(text.length);
    const total = typingMs(text);
    const started = Date.now();
    const id = setInterval(() => {
      const t = Math.min(1, (Date.now() - started) / total);
      // Ease out: quick at first, settling at the end.
      const n = Math.round(text.length * (1 - (1 - t) ** 2));
      setShown(n);
      if (t >= 1) clearInterval(id);
    }, 33);
    return () => clearInterval(id);
  }, [text, reduced]);
  // Stop at a word, and close a bold that's only half typed.
  let part = shown >= text.length ? text : text.slice(0, shown).replace(/\S*$/, '');
  if ((part.match(/\*\*/g)?.length ?? 0) % 2) part += '**';
  return (
    <View>
      {/* The full text holds the space, so nothing below jumps while it types. */}
      <Rich text={text} variant={variant} style={{ opacity: 0 }} accessibilityElementsHidden />
      <View style={StyleSheet.absoluteFill}>
        <Rich text={part} variant={variant} accessibilityLabel={text} />
      </View>
    </View>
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
  shimmer: { flexDirection: 'row', flexWrap: 'wrap' },
  char: { fontSize: 15, fontWeight: '600', letterSpacing: -0.1 },
  todo: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  live: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.md },
});
