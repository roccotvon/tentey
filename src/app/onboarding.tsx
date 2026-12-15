import { router } from 'expo-router';
import { useEffect, useState, type ComponentType } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProfileForm } from '@/components/account/ProfileForm';
import { SignInForm } from '@/components/account/SignInForm';
import { TentTile } from '@/components/brand/TentMark';
import { Button, T } from '@/components/ui';
import { Bell, CalendarDays, Mail } from '@/components/ui/icons';
import { supabase } from '@/services/auth';
import { calendarPermission, connectDeviceCalendars } from '@/services/calendar';
import { connectMail, mailReady, providerName, type MailProvider } from '@/services/mail';
import { notifyPermission } from '@/services/notify';
import { myProfile } from '@/services/social';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

type Step = 'signup' | 'profile' | 'notifications' | 'calendar' | 'email';
const SETUP: Step[] = ['notifications', 'calendar', 'email'];

/**
 * First launch: a signup wall, then three one-tap setup steps (notifications, calendars, email),
 * each skippable. Someone who has already been through it and signs back in goes straight Home.
 */
export default function Onboarding() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const onboarded = useSettings((s) => s.onboarded);
  const set = useSettings((s) => s.set);
  const [step, setStep] = useState<Step | null>(null);

  useEffect(() => {
    void supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) return setStep('signup');
      const username = (await myProfile().catch(() => null))?.username;
      setStep(username ? 'notifications' : 'profile');
    });
  }, []);

  const finish = () => {
    set({ onboarded: true });
    router.replace('/home');
  };
  const next = () => {
    const i = step ? SETUP.indexOf(step) : -1;
    if (i === SETUP.length - 1) finish();
    else setStep(SETUP[i + 1]);
  };
  const afterAuth = (hasUsername: boolean) => {
    if (!hasUsername) setStep('profile');
    else if (onboarded) finish();
    else setStep('notifications');
  };

  if (!step) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  return (
    <View style={[styles.page, { backgroundColor: colors.bg, paddingTop: insets.top + 18, paddingBottom: insets.bottom + 24 }]}>
      {SETUP.includes(step) ? <Dots at={SETUP.indexOf(step)} /> : <View style={{ height: 6 }} />}
      <Animated.View key={step} entering={FadeIn.duration(260)} style={styles.body}>
        {step === 'signup' ? (
          <View style={styles.center}>
            <SignInForm
              title="The hub for every meeting."
              sub="Record meetings, send the follow-up in one tap, and talk it through with your team."
              footer="Free and open source. By continuing you agree to the Terms and Privacy Policy at tentey.com."
              onSignedIn={afterAuth}
            />
          </View>
        ) : step === 'profile' ? (
          <View style={styles.center}>
            <View style={styles.hero}>
              <TentTile size={56} />
              <T variant="serifTitle" align="center">
                What should your team call you?
              </T>
              <T variant="callout" tone="secondary" align="center" style={{ maxWidth: 300 }}>
                Teammates find and add you by your @username.
              </T>
            </View>
            <ProfileForm cta="Continue" onSaved={() => (onboarded ? finish() : setStep('notifications'))} />
          </View>
        ) : step === 'notifications' ? (
          <Ask
            icon={Bell}
            title="Know when it matters"
            sub="A nudge when a meeting is about to start, and another when its notes and action items are ready."
            cta="Allow notifications"
            onYes={async () => {
              await notifyPermission(true);
              next();
            }}
            onSkip={next}
          />
        ) : step === 'calendar' ? (
          <Ask
            icon={CalendarDays}
            title="Bring every calendar"
            sub="Tentey reads all the calendars on this iPhone (iCloud, Google, Outlook, Exchange) and adds follow-ups to the right one."
            fine="Add Google or Outlook accounts in iPhone Settings, Calendar, Accounts, and they show up here."
            cta="Connect calendars"
            onYes={async () => {
              const ok = await connectDeviceCalendars();
              if (ok || (await calendarPermission(false)) === 'granted') set({ deviceCalendars: true });
              next();
            }}
            onSkip={next}
          />
        ) : (
          <EmailStep onDone={next} />
        )}
      </Animated.View>
    </View>
  );
}

function Dots({ at }: { at: number }) {
  const { colors } = useTheme();
  return (
    <View style={styles.dots}>
      {SETUP.map((s, i) => (
        <View key={s} style={[styles.dot, { backgroundColor: i <= at ? colors.text : colors.border, width: i === at ? 22 : 6 }]} />
      ))}
    </View>
  );
}

function Ask({
  icon: Icon,
  title,
  sub,
  fine,
  cta,
  onYes,
  onSkip,
  children,
}: {
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  title: string;
  sub: string;
  fine?: string;
  cta?: string;
  onYes?: () => Promise<void>;
  onSkip: () => void;
  children?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  return (
    <View style={styles.ask}>
      <Animated.View entering={FadeInDown.duration(360)} style={styles.hero}>
        <View style={[styles.badge, { backgroundColor: colors.accent }]}>
          <Icon size={30} color={colors.onAccent} strokeWidth={1.8} />
        </View>
        <T variant="serifTitle" align="center">
          {title}
        </T>
        <T variant="callout" tone="secondary" align="center" style={{ maxWidth: 320 }}>
          {sub}
        </T>
      </Animated.View>
      <View style={{ gap: 10 }}>
        {children}
        {cta && onYes ? (
          <Button
            label={cta}
            loading={busy}
            onPress={() => {
              setBusy(true);
              void onYes().finally(() => setBusy(false));
            }}
          />
        ) : null}
        <Button label="Not now" variant="ghost" onPress={onSkip} />
        {fine ? (
          <T variant="caption" tone="tertiary" align="center">
            {fine}
          </T>
        ) : null}
      </View>
    </View>
  );
}

function EmailStep({ onDone }: { onDone: () => void }) {
  const providers = (['google', 'microsoft'] as MailProvider[]).filter((p) => mailReady(p) && Platform.OS !== 'web');
  const [busy, setBusy] = useState<MailProvider | null>(null);
  const connect = async (p: MailProvider) => {
    setBusy(p);
    try {
      const email = await connectMail(p);
      if (email) {
        toast(`Connected ${email}`);
        onDone();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t connect', { tone: 'warn' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Ask
      icon={Mail}
      title="Send from your email"
      sub="Follow-ups and meeting invites go out from your own Gmail or Outlook. Tentey can send, never read your inbox."
      fine={providers.length ? 'Your sign-in stays on this phone.' : 'Email connects once this build has its Google and Microsoft sign-in set up. You can do it later in Settings.'}
      onSkip={onDone}
    >
      {providers.map((p, i) => (
        <Button key={p} label={`Continue with ${p === 'google' ? 'Gmail' : providerName(p)}`} variant={i === 0 ? 'primary' : 'secondary'} loading={busy === p} disabled={busy !== null} onPress={() => void connect(p)} />
      ))}
    </Ask>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: space.gutter },
  body: { flex: 1, width: '100%', maxWidth: 480, alignSelf: 'center' },
  center: { flex: 1, justifyContent: 'center', gap: 22 },
  ask: { flex: 1, justifyContent: 'space-between', paddingTop: 40 },
  hero: { alignItems: 'center', gap: 12 },
  badge: { width: 72, height: 72, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  dots: { flexDirection: 'row', gap: 6, justifyContent: 'center', height: 6 },
  dot: { height: 6, borderRadius: 3 },
});
