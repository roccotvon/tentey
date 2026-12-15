import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Glass, PressableScale } from '@/components/ui';
import { CalendarDays, House, MessageCircle, NotepadText, Users, type LucideIcon } from '@/components/ui/icons';
import { useListener } from '@/features/listen/listener';
import { useTheme } from '@/theme/ThemeProvider';
import { layout, shadow } from '@/theme/tokens';

const ICONS: Record<string, LucideIcon> = { home: House, notes: NotepadText, ask: MessageCircle, schedule: CalendarDays, teams: Users };
const SLOT = 58;
const H = layout.tabBarHeight;
const SPRING = { damping: 20, stiffness: 260, mass: 0.8 };

/**
 * A compact floating capsule: Home, Notes, Ask, Schedule, Teams. Icons only (labels go to screen
 * readers); a soft pill glides behind the active tab. A red dot on Home means Tentey is recording.
 * It steps aside while the keyboard is up, so a composer can sit at the bottom.
 */
export function TabBar({ state, navigateToTab, emitter, descriptors }: BottomTabBarProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const recording = useListener((s) => s.phase === 'listening');
  const [keyboard, setKeyboard] = useState(false);

  const x = useSharedValue(state.index);
  useEffect(() => {
    x.value = withSpring(state.index, SPRING);
  }, [state.index, x]);
  const pill = useAnimatedStyle(() => ({ transform: [{ translateX: 6 + x.value * SLOT }] }));

  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboard(false));
    return () => (show.remove(), hide.remove());
  }, []);
  const away = useSharedValue(0);
  useEffect(() => {
    away.value = withTiming(keyboard ? 1 : 0, { duration: 180 });
  }, [keyboard, away]);
  const lift = useAnimatedStyle(() => ({ opacity: 1 - away.value, transform: [{ translateY: away.value * 40 }] }));

  return (
    <Animated.View pointerEvents={keyboard ? 'none' : 'box-none'} style={[styles.wrap, { paddingBottom: Math.max(insets.bottom - 8, 14) }, lift]}>
      <View style={[styles.shadow, shadow.soft]}>
        <Glass radius={H / 2} intensity={70} style={[styles.bar, { width: SLOT * state.routes.length + 12, borderColor: colors.border }]}>
          <Animated.View pointerEvents="none" style={[styles.pill, { backgroundColor: colors.surface3 }, pill]} />
          <View style={styles.row}>
            {state.routes.map((route, i) => {
              const focused = state.index === i;
              const Icon = ICONS[route.name] ?? House;
              const label = (descriptors[route.key]?.options.title as string) ?? route.name;
              return (
                <PressableScale
                  key={route.key}
                  haptic="tick"
                  scaleTo={0.86}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: focused }}
                  accessibilityLabel={label}
                  onPress={() => {
                    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                    if (!focused && !event.defaultPrevented) navigateToTab(route.key);
                  }}
                  style={styles.slot}
                >
                  <View>
                    <Icon size={20} color={focused ? colors.text : colors.textTertiary} strokeWidth={focused ? 2.1 : 1.7} />
                    {route.name === 'home' && recording ? <View style={[styles.rec, { backgroundColor: colors.live, borderColor: colors.bg }]} /> : null}
                  </View>
                </PressableScale>
              );
            })}
          </View>
        </Glass>
      </View>
    </Animated.View>
  );
}

/** How much room the floating bar takes at the bottom of a tab screen. */
export const tabBarSpace = (bottomInset: number) => Math.max(bottomInset - 8, 14) + H;

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  shadow: { borderRadius: H / 2 },
  bar: { height: H, borderRadius: H / 2, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  slot: { width: SLOT, height: H, alignItems: 'center', justifyContent: 'center' },
  pill: { position: 'absolute', left: 0, top: 7, width: SLOT, height: H - 14, borderRadius: (H - 14) / 2 },
  rec: { position: 'absolute', top: -3, right: -5, width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 },
});
