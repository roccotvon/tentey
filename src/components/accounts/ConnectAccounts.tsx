import { useEffect, useState, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, LinearTransition, useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { AppleLogo, GoogleLogo, MicrosoftLogo } from '@/components/brand/ProviderLogos';
import { Button, PressableScale, T } from '@/components/ui';
import { ChevronDown } from '@/components/ui/icons';
import { confirm } from '@/lib/dialog';
import {
  calendarPermission,
  calendarProviderReady,
  connectCalendar,
  connectDeviceCalendars,
  disconnectCalendar,
  useCalendar,
  useCalendarAccounts,
  type CalendarProvider,
} from '@/services/calendar';
import { loadCalendarAccounts } from '@/services/calendarAccounts';
import { connectMail, disconnectMail, loadMailAccounts, mailReady, useMail, type MailProvider } from '@/services/mail';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

type Provider = CalendarProvider & MailProvider;
type Kind = 'calendar' | 'mail';

const NAMES: Record<Provider, { title: string; calendar: string; mail: string }> = {
  google: { title: 'Google', calendar: 'Google Calendar', mail: 'Gmail' },
  microsoft: { title: 'Microsoft', calendar: 'Outlook Calendar', mail: 'Outlook Mail' },
};

const ease = Easing.out(Easing.cubic);
const layout = LinearTransition.duration(220).easing(ease);

/**
 * Google and Microsoft, each a row that opens into its services (calendar, and email that can only
 * send). Each service connects on its own. The iPhone's own calendars sit underneath.
 * `bare` leaves out the rounded surface, for use inside a settings Group.
 */
export function ConnectAccounts({ bare }: { bare?: boolean }) {
  const { colors } = useTheme();
  const calendars = useCalendarAccounts((s) => s.accounts);
  const mail = useMail((s) => s.accounts);
  const status = useCalendar((s) => s.status);
  const [open, setOpen] = useState<Provider | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!useCalendarAccounts.getState().loaded) void loadCalendarAccounts().catch(() => {});
    void loadMailAccounts().catch(() => {});
    void calendarPermission(false);
  }, []);

  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await work();
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : 'Couldn’t connect', { tone: 'warn' });
    } finally {
      setBusy(null);
    }
  };

  const connect = (p: Provider, s: Kind) =>
    void run(`${p}.${s}`, async () => {
      const email = s === 'calendar' ? await connectCalendar(p) : await connectMail(p);
      if (email) toast(`Connected ${email}`);
    });

  const disconnect = (p: Provider, s: Kind) =>
    void confirm(
      `Disconnect ${NAMES[p][s]}?`,
      s === 'calendar' ? 'Its events leave your schedule until you connect it again.' : 'Tentey won’t be able to send from it until you connect it again.',
      'Disconnect',
      { destructive: true },
    ).then((yes) => {
      if (yes) void run(`${p}.${s}`, () => (s === 'calendar' ? disconnectCalendar(p) : disconnectMail(p)));
    });

  const providers = (['google', 'microsoft'] as Provider[]).filter((p) => calendarProviderReady(p) || mailReady(p) || calendars[p] || mail[p]);
  const deviceOn = status === 'granted';

  const action = (on: boolean, key: string, connectIt: () => void, disconnectIt: () => void) =>
    on ? (
      <Button label="Disconnect" size="sm" variant="ghost" disabled={busy !== null} onPress={disconnectIt} />
    ) : (
      <Button label="Connect" size="sm" variant="secondary" loading={busy === key} disabled={busy !== null && busy !== key} onPress={connectIt} />
    );

  const content = (
    <>
      {providers.map((p) => {
        const isOpen = open === p;
        const connected = [calendars[p], mail[p]].filter(Boolean).length;
        return (
          <Animated.View key={p} layout={layout} style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
            <PressableScale
              haptic="tick"
              scaleTo={0.99}
              onPress={() => setOpen(isOpen ? null : p)}
              accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }}
              accessibilityLabel={NAMES[p].title}
              style={styles.row}
            >
              <View style={styles.logo}>{p === 'google' ? <GoogleLogo size={18} /> : <MicrosoftLogo size={16} />}</View>
              <T variant="callout" weight="600" style={{ flex: 1 }}>
                {NAMES[p].title}
              </T>
              {connected ? (
                <T variant="footnote" tone="tertiary">
                  {connected} connected
                </T>
              ) : null}
              <Chevron open={isOpen} />
            </PressableScale>
            {isOpen ? (
              <Animated.View entering={FadeIn.duration(200).easing(ease)} exiting={FadeOut.duration(120)} style={styles.services}>
                <Service
                  title={NAMES[p].calendar}
                  sub={calendars[p]}
                  action={action(Boolean(calendars[p]), `${p}.calendar`, () => connect(p, 'calendar'), () => disconnect(p, 'calendar'))}
                />
                <Service
                  title={NAMES[p].mail}
                  sub={mail[p] ?? 'Send only'}
                  action={action(Boolean(mail[p]), `${p}.mail`, () => connect(p, 'mail'), () => disconnect(p, 'mail'))}
                />
              </Animated.View>
            ) : null}
          </Animated.View>
        );
      })}
      {status !== 'unavailable' ? (
        <Animated.View layout={layout} style={styles.row}>
          <View style={styles.logo}>
            <View style={[styles.disc, { backgroundColor: colors.bg }]}>
              <AppleLogo size={14} color={colors.text} />
            </View>
          </View>
          <View style={{ flex: 1, gap: 1 }}>
            <T variant="callout" weight="600">
              iPhone calendars
            </T>
            {status === 'denied' ? (
              <T variant="caption" tone="tertiary">
                Off in iPhone Settings
              </T>
            ) : null}
          </View>
          {action(
            deviceOn,
            'device',
            () => void run('device', () => connectDeviceCalendars()),
            () =>
              void confirm('Turn off iPhone calendars?', 'Calendar access is switched off in iPhone Settings › Apps › Tentey › Calendars.', 'Open Settings').then((yes) => {
                if (yes) void Linking.openSettings();
              }),
          )}
        </Animated.View>
      ) : null}
    </>
  );

  return bare ? content : <View style={[styles.card, { backgroundColor: colors.surface }]}>{content}</View>;
}

function Chevron({ open }: { open: boolean }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: withTiming(open ? '180deg' : '0deg', { duration: 220, easing: ease }) }] }));
  return (
    <Animated.View style={style}>
      <ChevronDown size={16} color={colors.textTertiary} />
    </Animated.View>
  );
}

function Service({ title, sub, action }: { title: string; sub?: string; action: ReactNode }) {
  return (
    <View style={styles.service}>
      <View style={{ flex: 1, gap: 1 }}>
        <T variant="callout" numberOfLines={1}>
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

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderCurve: 'continuous', paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10 },
  logo: { width: 26, alignItems: 'center' },
  disc: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  services: { paddingLeft: 38, paddingBottom: 6 },
  service: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingVertical: 6 },
});
