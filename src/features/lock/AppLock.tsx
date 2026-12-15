import * as LocalAuthentication from 'expo-local-authentication';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { TentTile } from '@/components/brand/TentMark';
import { Button, T } from '@/components/ui';
import { useSettings } from '@/state/settings';
import { useTheme } from '@/theme/ThemeProvider';

/** Back within this long and the app stays open; longer and Face ID is asked for again. */
const GRACE_MS = 60_000;

const native = process.env.EXPO_OS === 'ios' || process.env.EXPO_OS === 'android';

/** Whether this phone can lock Tentey behind Face ID, Touch ID or its passcode. */
export async function canLock(): Promise<boolean> {
  if (!native) return false;
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

/** Asks for Face ID (falling back to the passcode). True when it's them. */
export async function unlock(reason = 'Unlock your notes'): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: 'Cancel', disableDeviceFallback: false });
    return r.success;
  } catch {
    return false;
  }
}

/**
 * Keeps notes private. With the lock on, Tentey opens behind Face ID and locks again after a minute
 * away, and the app switcher shows a plain Tentey cover instead of your notes. Nothing covers the
 * screen for system sheets (sign-in, permissions, Control Center): only when the app really leaves.
 */
export function AppLock() {
  const { colors } = useTheme();
  const enabled = useSettings((s) => s.appLock);
  const [locked, setLocked] = useState(enabled && native);
  const [hidden, setHidden] = useState(false);
  const leftAt = useRef(0);
  const asking = useRef(false);

  const tryUnlock = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    const ok = await unlock();
    asking.current = false;
    if (ok) setLocked(false);
  }, []);

  useEffect(() => {
    if (locked) void tryUnlock();
  }, [locked, tryUnlock]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') {
        setHidden(useSettings.getState().appLock);
        if (s === 'background' && !asking.current) leftAt.current = Date.now();
      } else if (s === 'active') {
        setHidden(false);
        if (useSettings.getState().appLock && native && leftAt.current && Date.now() - leftAt.current > GRACE_MS) setLocked(true);
        leftAt.current = 0;
      }
    });
    return () => sub.remove();
  }, []);

  if (locked) {
    return (
      <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(220)} style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: colors.bg }]}>
        <TentTile size={64} />
        <T variant="serifTitle" style={{ marginTop: 18 }}>
          Tentey is locked
        </T>
        <T variant="callout" tone="secondary" style={{ marginTop: 4 }}>
          Your notes stay private.
        </T>
        <Button label="Unlock" onPress={() => void tryUnlock()} style={{ marginTop: 24, alignSelf: 'stretch', marginHorizontal: 40 }} />
      </Animated.View>
    );
  }
  if (!hidden || !native) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: colors.bg }]}>
        <TentTile size={56} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
});
