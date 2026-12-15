import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { T } from '@/components/ui';
import { Check, Send } from '@/components/ui/icons';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * The first screen's picture: what Tentey actually does, as three real-looking pieces stacked on
 * top of each other. A meeting being recorded, the to-dos it produced, and the follow-up going out.
 */
export function WelcomeArt() {
  const { colors } = useTheme();
  const card = { backgroundColor: colors.bgElevated, borderColor: colors.border };

  return (
    <View style={styles.stage} accessible accessibilityLabel="A meeting being recorded, its to-dos, and the follow-up email sent">
      {/* the meeting, recording */}
      <Animated.View entering={FadeInDown.duration(520).delay(80)} style={[styles.card, styles.rec, card, { transform: [{ rotate: '-3deg' }] }]}>
        <View style={styles.row}>
          <View style={[styles.live, { backgroundColor: colors.live }]} />
          <T variant="mono" tone="secondary">REC 18:42</T>
        </View>
        <T variant="headline" style={{ marginTop: 10 }}>Atlas pricing call</T>
        <T variant="footnote" tone="tertiary">Maya, Jon and you</T>
        <Wave color={colors.text} />
      </Animated.View>

      {/* the to-dos it made */}
      <Animated.View entering={FadeInDown.duration(520).delay(240)} style={[styles.card, styles.todos, card, { transform: [{ rotate: '2.5deg' }] }]}>
        <T variant="overline" tone="tertiary">To-dos</T>
        <Todo done label="Send the quote" who="Maya" />
        <Todo done label="Book security" who="Jon" />
        <Todo label="Loop in legal" who="You" />
      </Animated.View>

      {/* the follow-up, sent */}
      <Animated.View entering={FadeInDown.duration(520).delay(420)} style={[styles.sent, { backgroundColor: colors.text, transform: [{ rotate: '-4deg' }] }]}>
        <Send size={14} color={colors.bg} strokeWidth={2.2} />
        <T variant="subhead" style={{ color: colors.bg }}>Follow-up sent</T>
      </Animated.View>
    </View>
  );
}

function Todo({ label, who, done = false }: { label: string; who: string; done?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={styles.todo}>
      <View style={[styles.box, done ? { backgroundColor: colors.text, borderColor: colors.text } : { borderColor: colors.borderStrong }]}>
        {done ? <Check size={11} color={colors.bg} strokeWidth={3} /> : null}
      </View>
      <T variant="callout" style={{ flex: 1 }} numberOfLines={1}>{label}</T>
      <T variant="mono" tone="tertiary">{who}</T>
    </View>
  );
}

const BARS = [0.45, 0.8, 0.55, 1, 0.7, 0.4, 0.9, 0.6, 0.35, 0.75, 0.5, 0.85, 0.45, 0.65];

/** A small waveform that moves while the meeting records. */
function Wave({ color }: { color: string }) {
  return (
    <View style={styles.wave}>
      {BARS.map((h, i) => (
        <Bar key={i} h={h} i={i} color={color} />
      ))}
    </View>
  );
}

function Bar({ h, i, color }: { h: number; i: number; color: string }) {
  const reduce = useReducedMotion();
  const v = useSharedValue(h);
  useEffect(() => {
    if (reduce) return;
    const ms = 520 + (i % 4) * 90;
    v.value = withDelay(i * 40, withRepeat(withSequence(withTiming(Math.max(0.2, h * 0.4), { duration: ms, easing: Easing.inOut(Easing.quad) }), withTiming(h, { duration: ms, easing: Easing.inOut(Easing.quad) })), -1));
  }, [h, i, reduce, v]);
  const style = useAnimatedStyle(() => ({ height: 26 * v.value }));
  return <Animated.View style={[styles.bar, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  stage: { height: 318, width: '100%', maxWidth: 340, alignSelf: 'center' },
  card: {
    position: 'absolute',
    borderRadius: 22,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 6,
  },
  rec: { top: 4, left: 0, width: '74%' },
  todos: { top: 136, right: 0, width: '78%', gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  live: { width: 8, height: 8, borderRadius: 4 },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 30, marginTop: 12 },
  bar: { width: 4, borderRadius: 2 },
  todo: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  box: { width: 18, height: 18, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  sent: {
    position: 'absolute',
    left: 18,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
});
