import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, ThemeProvider as NavThemeProvider, Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { SplashOverlay } from '@/components/brand/SplashOverlay';
import { RecordingPill } from '@/components/listen/RecordingPill';
import { DialogHost, Toast } from '@/components/ui';
import { ListenerHost } from '@/features/listen/listener';
import { setCurrentPath, useNotificationRouting } from '@/services/notify';
import { registerPush } from '@/services/push';
import { supabase } from '@/services/auth';
import { AppLock } from '@/features/lock/AppLock';
import { checkCalendars } from '@/services/calendar';
import { startSync } from '@/services/sync';
import { FONT_ASSETS } from '@/theme/fonts';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { layout } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => {});

const sheet = {
  presentation: 'formSheet' as const,
  sheetGrabberVisible: true,
  sheetCornerRadius: 32,
  sheetAllowedDetents: [0.92, 1] as number[],
};

function Navigator() {
  const { colors, isDark } = useTheme();
  useNotificationRouting();
  const pathname = usePathname();
  useEffect(() => {
    setCurrentPath(pathname);
  }, [pathname]);
  useEffect(() => {
    void registerPush();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') void registerPush();
    });
    return () => data.subscription.unsubscribe();
  }, []);
  const base = isDark ? DarkTheme : DefaultTheme;
  const navTheme = { ...base, colors: { ...base.colors, background: colors.bg, card: colors.bg, text: colors.text, primary: colors.text } };
  return (
    <NavThemeProvider value={navTheme}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg, width: '100%', maxWidth: layout.readable, alignSelf: 'center' }, animation: 'slide_from_right', gestureEnabled: true, fullScreenGestureEnabled: true }}>
        <Stack.Screen name="index" options={{ animation: 'none' }} />
        <Stack.Screen name="onboarding" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="sign-in" options={sheet} />
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="note/[id]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="memories" options={sheet} />
        <Stack.Screen name="settings" options={sheet} />
        <Stack.Screen name="delete-account" options={sheet} />
        <Stack.Screen name="connections" options={sheet} />
        <Stack.Screen name="share/[id]" options={sheet} />
        <Stack.Screen name="username" options={sheet} />
        <Stack.Screen name="banner/[id]" options={sheet} />
        <Stack.Screen name="event" options={sheet} />
        <Stack.Screen name="find-time" options={sheet} />
        <Stack.Screen name="compose" options={sheet} />
        {/* Links land full screen, not in a sheet: they hand over to a full-screen team or note. */}
        <Stack.Screen name="join/[code]" options={{ animation: 'fade' }} />
        <Stack.Screen name="n/[code]" options={{ animation: 'fade' }} />
        <Stack.Screen name="team/new" options={sheet} />
        <Stack.Screen name="team/add" options={sheet} />
        <Stack.Screen name="team/pick" options={sheet} />
        <Stack.Screen name="team/task" options={sheet} />
        <Stack.Screen name="team/settings" options={sheet} />
        <Stack.Screen name="team/skills" options={sheet} />
        <Stack.Screen name="team/skill" options={sheet} />
        <Stack.Screen name="skill-run" options={sheet} />
        <Stack.Screen name="tentey" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="dm/[id]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="dm/new" options={sheet} />
        <Stack.Screen name="team/[id]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="team/thread" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="shared-note" options={{ animation: 'slide_from_right' }} />
      </Stack>
      <ListenerHost />
      <RecordingPill />
      <Toast />
      <DialogHost />
      <AppLock />
      <SplashOverlay />
    </NavThemeProvider>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS);
  const ready = fontsLoaded || Boolean(fontError);
  useEffect(() => {
    startSync();
    checkCalendars();
  }, []);
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
      <KeyboardProvider>
        <ThemeProvider>
          <Navigator />
        </ThemeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
