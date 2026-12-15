import { router } from 'expo-router';
import { useEffect, useState, type ComponentType } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProfileForm } from '@/components/account/ProfileForm';
import { SignInForm } from '@/components/account/SignInForm';
import { WelcomeArt } from '@/components/account/WelcomeArt';
import { TentMark, TentTile } from '@/components/brand/TentMark';
import { Button, Chip, T } from '@/components/ui';
import { Bell, CalendarDays, Mail, Sparkles } from '@/components/ui/icons';
import { setPerson, track } from '@/lib/analytics';
import { AI_DISCLOSURE } from '@/services/cloud';
import { supabase } from '@/services/auth';
import { calendarPermission, connectDeviceCalendars } from '@/services/calendar';
import { connectMail, mailReady, providerName, type MailProvider } from '@/services/mail';
import { notifyPermission } from '@/services/notify';
import { registerPush } from '@/services/push';
import { myProfile } from '@/services/social';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space, type as typeScale } from '@/theme/tokens';

type Step = 'signup' | 'profile' | 'source' | 'team' | 'ai' | 'notifications' | 'calendar' | 'email';
const SETUP: Step[] = ['source', 'team', 'ai', 'notifications', 'calendar', 'email'];

/**
 * First launch: a signup wall, two quick questions (where they heard of Tentey, what their team is
 * like), then three one-tap setup steps (notifications, calendars, email), each skippable. Someone who has already been through it and signs back in goes straight Home.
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
      setStep(username ? 'source' : 'profile');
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
    else setStep('source');
  };

  if (!step) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  return (
    <View style={[styles.page, { backgroundColor: colors.bg, paddingTop: insets.top + 18, paddingBottom: insets.bottom + 24 }]}>
      {SETUP.includes(step) ? <Dots at={SETUP.indexOf(step)} /> : <View style={{ height: 6 }} />}
      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        bottomOffset={24}
        showsVerticalScrollIndicator={false}
      >
      {/* Tapping anywhere outside a field puts the keyboard away. */}
      <Pressable accessible={false} onPress={Keyboard.dismiss} style={{ flex: 1 }}>
      <Animated.View key={step} entering={FadeIn.duration(260)} style={styles.body}>
        {step === 'signup' ? (
          <View style={{ flex: 1, gap: 8 }}>
            <View style={styles.brand}>
              <TentMark size={24} />
              <T variant="title3">Tentey</T>
            </View>
            <SignInForm
              art={<WelcomeArt />}
              title={'Every meeting,\nunder one tent.'}
              sub="Record it, get the to-dos, send the follow-up. Then talk it through with your team."
              footer="Free and open source."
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
            <ProfileForm cta="Continue" onSaved={() => (onboarded ? finish() : setStep('source'))} />
          </View>
        ) : step === 'source' ? (
          <SourceStep onDone={next} />
        ) : step === 'team' ? (
          <TeamStep onDone={next} />
        ) : step === 'ai' ? (
          <Ask
            icon={Sparkles}
            title="Tentey's AI"
            sub={AI_DISCLOSURE}
            fine="You can turn this off any time in Settings, under Privacy."
            cta="Allow"
            skipLabel="Don't allow"
            onYes={async () => {
              set({ aiConsent: true });
              next();
            }}
            onSkip={() => {
              set({ aiConsent: false });
              next();
            }}
          />
        ) : step === 'notifications' ? (
          <Ask
            icon={Bell}
            title="Know when it matters"
            sub="A nudge when a meeting is about to start, and another when its notes and action items are ready."
            cta="Allow notifications"
            onYes={async () => {
              if ((await notifyPermission(true)) === 'granted') void registerPush();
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
      </Pressable>
      </KeyboardAwareScrollView>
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
  skipLabel = 'Not now',
  children,
}: {
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  title: string;
  sub: string;
  fine?: string;
  cta?: string;
  onYes?: () => Promise<void>;
  onSkip: () => void;
  skipLabel?: string;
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
        <Button label={skipLabel} variant="ghost" onPress={onSkip} />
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

const SOURCES = ['A friend or coworker', 'X', 'TikTok', 'Instagram', 'LinkedIn', 'YouTube', 'Search', 'App Store', 'GitHub', 'Somewhere else'];
const SIZES = ['Just me', '2–10', '11–50', '51–200', '200+'];
const ROLES = ['Founder or exec', 'Sales', 'Product or engineering', 'Recruiting', 'Consulting', 'Something else'];

function QuestionHead({ title, sub }: { title: string; sub?: string }) {
  return (
    <Animated.View entering={FadeInDown.duration(360)} style={[styles.hero, { marginBottom: 8 }]}>
      <T variant="serifTitle" align="center">
        {title}
      </T>
      {sub ? (
        <T variant="callout" tone="secondary" align="center" style={{ maxWidth: 320 }}>
          {sub}
        </T>
      ) : null}
    </Animated.View>
  );
}

/** "Where did you hear about Tentey?" One tap moves on. */
function SourceStep({ onDone }: { onDone: () => void }) {
  const about = useSettings((s) => s.about);
  const set = useSettings((s) => s.set);
  const pick = (source: string) => {
    set({ about: { ...about, source } });
    setPerson({ heard_from: source });
    track('onboarding_source', { source });
    setTimeout(onDone, 220);
  };
  return (
    <View style={styles.ask}>
      <QuestionHead title="How did you hear about Tentey?" />
      <View style={styles.chips}>
        {SOURCES.map((x, i) => (
          <Animated.View key={x} entering={FadeInDown.duration(320).delay(60 + i * 30)}>
            <Chip label={x} selected={about.source === x} onPress={() => pick(x)} />
          </Animated.View>
        ))}
      </View>
      <Button label="Skip" variant="ghost" onPress={onDone} />
    </View>
  );
}

/** Team size, their role and a line about the team. The agents read that line as context. */
function TeamStep({ onDone }: { onDone: () => void }) {
  const { colors } = useTheme();
  const about = useSettings((s) => s.about);
  const set = useSettings((s) => s.set);
  const [size, setSize] = useState(about.size);
  const [role, setRole] = useState(about.role);
  const [team, setTeam] = useState(about.team);
  const save = () => {
    Keyboard.dismiss();
    const line = team.trim().slice(0, 280);
    set({ about: { ...about, size, role, team: line } });
    setPerson({ team_size: size || null, role: role || null });
    track('onboarding_team', { team_size: size || null, role: role || null, described: Boolean(line) });
    onDone();
  };
  return (
    <View style={[styles.ask, { gap: 26 }]}>
      <QuestionHead title="Tell us about your team" sub="Your agents use this to write notes and follow-ups the way your team talks." />
      <View style={{ gap: 10 }}>
        <T variant="footnote" tone="secondary" weight="500">
          How many people?
        </T>
        <View style={styles.chipsLeft}>
          {SIZES.map((x) => (
            <Chip key={x} label={x} size="sm" selected={size === x} onPress={() => setSize(size === x ? '' : x)} />
          ))}
        </View>
      </View>
      <View style={{ gap: 10 }}>
        <T variant="footnote" tone="secondary" weight="500">
          What do you do?
        </T>
        <View style={styles.chipsLeft}>
          {ROLES.map((x) => (
            <Chip key={x} label={x} size="sm" selected={role === x} onPress={() => setRole(role === x ? '' : x)} />
          ))}
        </View>
      </View>
      <View style={{ gap: 10 }}>
        <T variant="footnote" tone="secondary" weight="500">
          In a line, what does your team work on?
        </T>
        <TextInput
          value={team}
          onChangeText={setTeam}
          placeholder="We sell payroll software to restaurants."
          placeholderTextColor={colors.textTertiary}
          multiline
          maxLength={280}
          returnKeyType="done"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={() => Keyboard.dismiss()}
          style={[typeScale.body, styles.field, { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border }]}
        />
      </View>
      <View style={{ gap: 10 }}>
        <Button label="Continue" onPress={save} />
        <Button label="Skip" variant="ghost" onPress={onDone} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: space.gutter },
  body: { flex: 1, width: '100%', maxWidth: 480, alignSelf: 'center' },
  center: { flex: 1, justifyContent: 'center', gap: 22 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4 },
  ask: { flex: 1, justifyContent: 'space-between', paddingTop: 40 },
  hero: { alignItems: 'center', gap: 12 },
  badge: { width: 72, height: 72, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  dots: { flexDirection: 'row', gap: 6, justifyContent: 'center', height: 6 },
  dot: { height: 6, borderRadius: 3 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center', paddingVertical: 24 },
  chipsLeft: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { minHeight: 96, borderRadius: radius.lg, padding: 16, borderWidth: StyleSheet.hairlineWidth, textAlignVertical: 'top' },
});
