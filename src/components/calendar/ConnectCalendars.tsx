import { useEffect, useState, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { AppleLogo, GoogleLogo, MicrosoftLogo } from '@/components/brand/ProviderLogos';
import { Button, T } from '@/components/ui';
import { confirm } from '@/lib/dialog';
import {
  calendarPermission,
  calendarProviderName,
  calendarProviderReady,
  connectCalendar,
  connectDeviceCalendars,
  disconnectCalendar,
  useCalendar,
  useCalendarAccounts,
  type CalendarProvider,
} from '@/services/calendar';
import { loadCalendarAccounts } from '@/services/calendarAccounts';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** What's connected, handed to `onChange` after every connect or disconnect. */
export type CalendarConnections = { google?: string; microsoft?: string; device: boolean; any: boolean };

const connections = (): CalendarConnections => {
  const { accounts } = useCalendarAccounts.getState();
  const device = useCalendar.getState().status === 'granted';
  return { ...accounts, device, any: device || Boolean(accounts.google || accounts.microsoft) };
};

function Line({ logo, title, sub, action, last }: { logo: ReactNode; title: string; sub?: string; action: ReactNode; last?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      <View style={styles.logo}>{logo}</View>
      <View style={{ flex: 1, gap: 1 }}>
        <T variant="callout" weight="600" numberOfLines={1}>
          {title}
        </T>
        {sub ? (
          <T variant="caption" tone="tertiary" numberOfLines={1}>
            {sub}
          </T>
        ) : null}
      </View>
      {action}
    </View>
  );
}

/**
 * Google Calendar, Outlook and the iPhone's own calendars, each with Connect, and once connected
 * the account and Disconnect. Self-contained: drop it into onboarding, Settings or an empty
 * schedule. `bare` leaves out the rounded surface, for use inside a settings Group.
 */
export function ConnectCalendars({ onChange, bare }: { onChange?: (c: CalendarConnections) => void; bare?: boolean }) {
  const { colors } = useTheme();
  const accounts = useCalendarAccounts((s) => s.accounts);
  const status = useCalendar((s) => s.status);
  const [busy, setBusy] = useState<CalendarProvider | 'device' | null>(null);

  useEffect(() => {
    if (!useCalendarAccounts.getState().loaded) void loadCalendarAccounts().catch(() => {});
    void calendarPermission(false);
  }, []);

  const run = async (who: CalendarProvider | 'device', work: () => Promise<unknown>) => {
    setBusy(who);
    try {
      await work();
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : 'Couldn’t connect that calendar', { tone: 'warn' });
    } finally {
      setBusy(null);
      onChange?.(connections());
    }
  };

  const connect = (p: CalendarProvider) =>
    run(p, async () => {
      const email = await connectCalendar(p);
      if (email) toast(`Connected ${email}`);
    });

  const disconnect = (p: CalendarProvider) =>
    void confirm(`Disconnect ${calendarProviderName(p)}?`, `Its events leave your schedule, and Tentey can’t add to it until you connect it again.`, 'Disconnect', { destructive: true }).then(
      (yes) => {
        if (yes) void run(p, () => disconnectCalendar(p));
      },
    );

  const connectDevice = () => run('device', () => connectDeviceCalendars());

  // iOS keeps calendar access itself, so turning it off happens in iPhone Settings.
  const disconnectDevice = () =>
    void confirm('Turn off iPhone calendars?', 'Calendar access is switched off in iPhone Settings › Apps › Tentey › Calendars.', 'Open Settings').then((yes) => {
      if (yes) void Linking.openSettings();
    });

  const providers = (['google', 'microsoft'] as CalendarProvider[]).filter((p) => accounts[p] || calendarProviderReady(p));
  const deviceOn = status === 'granted';
  const deviceSub = deviceOn ? 'iCloud and accounts on this iPhone' : status === 'denied' ? 'Off in iPhone Settings' : status === 'unavailable' ? 'Not on this device' : 'iCloud and accounts on this iPhone';

  const action = (connected: boolean, who: CalendarProvider | 'device', on: () => void, off: () => void) =>
    connected ? (
      <Button label="Disconnect" size="sm" variant="ghost" disabled={busy !== null} onPress={off} />
    ) : (
      <Button label="Connect" size="sm" variant="secondary" loading={busy === who} disabled={busy !== null && busy !== who} onPress={on} />
    );

  const rows = (
    <>
      {providers.map((p, i) => (
        <Line
          key={p}
          last={status === 'unavailable' && i === providers.length - 1}
          logo={p === 'google' ? <GoogleLogo size={16} /> : <MicrosoftLogo size={14} />}
          title={calendarProviderName(p)}
          sub={accounts[p] ?? (p === 'google' ? 'Google account' : 'Outlook, Hotmail or Microsoft 365')}
          action={action(Boolean(accounts[p]), p, () => void connect(p), () => disconnect(p))}
        />
      ))}
      {status !== 'unavailable' ? (
        <Line
          logo={
            <View style={[styles.disc, { backgroundColor: colors.bg }]}>
              <AppleLogo size={14} color={colors.text} />
            </View>
          }
          title="iPhone calendars"
          sub={deviceSub}
          action={action(deviceOn, 'device', () => void connectDevice(), disconnectDevice)}
          last
        />
      ) : null}
    </>
  );

  return bare ? rows : <View style={[styles.card, { backgroundColor: colors.surface }]}>{rows}</View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderCurve: 'continuous', paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10 },
  logo: { width: 26, alignItems: 'center' },
  disc: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
