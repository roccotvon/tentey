import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { supabase } from '@/services/auth';
import { notifyPermission } from '@/services/notify';

/**
 * Remote push for team chat: when a teammate posts or an agent answers, Tentey's server sends a
 * push to everyone else in the team. This keeps the device's Expo push token on the account.
 * Everything else Tentey notifies about is local (see notify.ts).
 */

let registered: string | null = null;

/** Saves this phone's push token on the signed-in account. Quiet no-op without permission or a session. */
export async function registerPush(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    if ((await notifyPermission(false)) !== 'granted') return;
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user.id;
    if (!user) return;
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
    const token = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
    if (!token || registered === `${user}:${token}`) return;
    const { error } = await supabase
      .from('push_tokens')
      .upsert({ token, user_id: user, platform: Platform.OS === 'android' ? 'android' : 'ios', updated_at: new Date().toISOString() }, { onConflict: 'token' });
    if (!error) registered = `${user}:${token}`;
  } catch {
    // No push credentials in this build, or offline: local notifications still work.
  }
}

/** Forgets this phone on sign-out, so the next person to sign in here doesn't get your team's pushes. */
export async function unregisterPush(): Promise<void> {
  if (Platform.OS === 'web' || !registered) return;
  const token = registered.split(':').slice(1).join(':');
  registered = null;
  await supabase.from('push_tokens').delete().eq('token', token).then(
    () => {},
    () => {},
  );
}
