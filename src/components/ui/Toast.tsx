import { Check, Info, TriangleAlert } from '@/components/ui/icons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useUI } from '@/state/ui';
import { haptics } from '@/theme/haptics';
import { type as typeScale } from '@/theme/tokens';

const DOT = 36;
const DURATION = 2600;

/**
 * A small, quiet pill at the top: fades in with a few points of drift,
 * a hairline drains along the bottom, then it fades away. Optional action
 * (e.g. Undo) keeps it open a little longer.
 */
export function Toast() {
  const toast = useUI((s) => s.toast);
  const hide = useUI((s) => s.hideToast);
  const insets = useSafeAreaInsets();
  const [w, setW] = useState(0);
  const open = useSharedValue(0);
  const drop = useSharedValue(0);
  const life = useSharedValue(0);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.action ? DURATION + 1600 : DURATION;
    drop.value = 0;
    open.value = 1;
    life.value = 0;
    drop.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) });
    life.value = withDelay(220, withTiming(1, { duration: ms - 440, easing: Easing.linear }));
    const close = setTimeout(() => {
      drop.value = withTiming(0, { duration: 180, easing: Easing.in(Easing.cubic) });
    }, ms - 200);
    const t = setTimeout(hide, ms);
    return () => {
      clearTimeout(t);
      clearTimeout(close);
    };
  }, [toast, hide, open, drop, life]);

  const shell = useAnimatedStyle(() => ({
    width: Math.max(DOT, w),
    opacity: drop.value,
    transform: [{ translateY: interpolate(drop.value, [0, 1], [-6, 0]) }],
  }));
  const content = useAnimatedStyle(() => ({ opacity: open.value }));
  const bar = useAnimatedStyle(() => ({ transform: [{ scaleX: 1 - life.value }] }));

  if (!toast) return null;
  const Icon = toast.tone === 'warn' ? TriangleAlert : toast.tone === 'info' ? Info : Check;

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 8 }]}>
      {/* Invisible copy to measure the open width. */}
      <View style={styles.measure} onLayout={(e) => setW(Math.min(340, e.nativeEvent.layout.width))} pointerEvents="none">
        <Inner text={toast.text} actionLabel={toast.action?.label} Icon={Icon} />
      </View>
      <Animated.View style={[styles.shell, shell]} accessibilityLiveRegion="polite" accessibilityLabel={toast.text}>
        <Animated.View style={[styles.contentRow, content]}>
          <Inner
            text={toast.text}
            actionLabel={toast.action?.label}
            Icon={Icon}
            onAction={() => {
              haptics.tap();
              toast.action?.onPress();
              hide();
            }}
          />
        </Animated.View>
        <Animated.View style={[styles.life, bar]} />
      </Animated.View>
    </View>
  );
}

function Inner({
  text,
  actionLabel,
  Icon,
  onAction,
}: {
  text: string;
  actionLabel?: string;
  Icon: typeof Check;
  onAction?: () => void;
}) {
  return (
    <View style={styles.inner}>
      <View style={styles.icon}>
        <Icon size={13} color="#0A0A0B" strokeWidth={3} />
      </View>
      <Text style={[typeScale.subhead, styles.text]} numberOfLines={1}>
        {text}
      </Text>
      {actionLabel ? (
        <Pressable onPress={onAction} hitSlop={10} accessibilityRole="button" accessibilityLabel={actionLabel} style={styles.action}>
          <Text style={[typeScale.subhead, styles.actionText]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 1000 },
  measure: { position: 'absolute', opacity: 0, alignSelf: 'center' },
  shell: {
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: '#000',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  contentRow: { position: 'absolute', left: 0, top: 0, bottom: 0, justifyContent: 'center' },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingLeft: 7, paddingRight: 16, height: DOT },
  icon: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#F4F4F1', alignItems: 'center', justifyContent: 'center' },
  text: { color: '#F4F4F1', maxWidth: 250 },
  action: { marginLeft: 4, paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)', justifyContent: 'center' },
  actionText: { color: '#F4F4F1', fontWeight: '600' },
  life: { position: 'absolute', left: 14, right: 14, bottom: 0, height: 1.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.35)' },
});
