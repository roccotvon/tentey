import { router } from 'expo-router';
import { useEffect, useState, type ComponentType } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { KeyboardAvoidingView, KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import Animated, { FadeIn, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ProfileForm } from '@/components/account/ProfileForm';
import { SignInForm } from '@/components/account/SignInForm';
import { WelcomeArt } from '@/components/account/WelcomeArt';
import { ConnectCalendars } from '@/components/calendar/ConnectCalendars';
import { TentTile } from '@/components/brand/TentMark';
import { Button, Chip, T } from '@/components/ui';
import { Bell, CalendarDays, Mail, Sparkles } from '@/components/ui/icons';
import { setPerson, track } from '@/lib/analytics';
import { AI_DISCLOSURE } from '@/services/cloud';
import { supabase } from '@/services/auth';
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
    <View style={[styles.page, { backgroundColor: colors.bg, paddingTop: insets.top + 10, paddingBottom: insets.bottom + 16 }]}>
      {/* Always drawn, in the same spot on every step, so it never jumps; hidden before setup starts. */}
      <Progress at={SETUP.indexOf(step)} />
      {step === 'signup' ? (
        // The first screen fits the phone: no scrolling, no rubber band. The keyboard lifts the email field.
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <Animated.View entering={FadeIn.duration(220)} style={[styles.body, { gap: 8 }]}>
            <View style={styles.brand}>
              <TentTile size={30} />
              <T variant="title3">Tentey</T>
            </View>
            <SignInForm art={<WelcomeArt />} title={'Every meeting,\nunder one tent.'} sub="" footer="Free and open source." onSignedIn={afterAuth} />
          </Animated.View>
        </KeyboardAvoidingView>
      ) : (
      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        bottomOffset={24}
        bounces={false}
        alwaysBounceVertical={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
      >
      {/* Tapping anywhere outside a field puts the keyboard away. */}
      <Pressable accessible={false} onPress={Keyboard.dismiss} style={{ flex: 1 }}>
      <Animated.View key={step} entering={FadeIn.duration(200)} style={styles.body}>
        {step === 'profile' ? (
          <View style={styles.center}>
            <View style={styles.hero}>
              <TentTile size={52} />
              <T variant="serifTitle" align="center">
                Pick a username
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
            symbol="sparkles"
            icon={Sparkles}
            title="Use Tentey’s AI?"
            sub={AI_DISCLOSURE}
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
            symbol="bell.badge"
            icon={Bell}
            title="Get a nudge before meetings and when notes are ready"
            cta="Allow notifications"
            onYes={async () => {
              if ((await notifyPermission(true)) === 'granted') void registerPush();
              next();
            }}
            onSkip={next}
          />
        ) : step === 'calendar' ? (
          <Ask symbol="calendar" icon={CalendarDays} title="Connect your calendars" cta="Continue" onYes={async () => next()} onSkip={next}>
            <ConnectCalendars onChange={(c) => c.device && set({ deviceCalendars: true })} />
          </Ask>
        ) : (
          <EmailStep onDone={next} />
        )}
      </Animated.View>
      </Pressable>
      </KeyboardAwareScrollView>
      )}
    </View>
  );
}

/** Setup progress: fixed segments that fill in. Same size and place on every step. */
function Progress({ at }: { at: number }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.progress, { opacity: at < 0 ? 0 : 1 }]} accessibilityLabel={at < 0 ? undefined : `Step ${at + 1} of ${SETUP.length}`}>
      {SETUP.map((s, i) => (
        <Segment key={s} on={i <= at} track={colors.border} fill={colors.text} />
      ))}
    </View>
  );
}

function Segment({ on, track, fill }: { on: boolean; track: string; fill: string }) {
  const style = useAnimatedStyle(() => ({ opacity: withTiming(on ? 1 : 0, { duration: 220 }) }));
  return (
    <View style={[styles.segment, { backgroundColor: track }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: fill }, style]} />
    </View>
  );
}

function Ask({
  symbol,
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
  /** An SF Symbol on iPhone; `icon` is the fallback elsewhere. */
  symbol?: SFSymbol;
  icon: ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  title: string;
  sub?: string;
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
      <View style={styles.hero}>
        {symbol ? (
          <SymbolView name={symbol} size={46} type="hierarchical" tintColor={colors.text} fallback={<Icon size={40} color={colors.text} strokeWidth={1.6} />} />
        ) : (
          <Icon size={40} color={colors.text} strokeWidth={1.6} />
        )}
        <T variant="serifTitle" align="center">
          {title}
        </T>
        {sub ? (
          <T variant="callout" tone="secondary" align="center" style={{ maxWidth: 330 }}>
            {sub}
          </T>
        ) : null}
      </View>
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
      symbol="envelope"
      icon={Mail}
      title="Send follow-ups from your email"
      fine={providers.length ? 'Tentey can send, never read your inbox.' : 'You can connect email later in Settings.'}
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
    <View style={[styles.hero, { marginBottom: 8 }]}>
      <T variant="serifTitle" align="center">
        {title}
      </T>
      {sub ? (
        <T variant="callout" tone="secondary" align="center" style={{ maxWidth: 320 }}>
          {sub}
        </T>
      ) : null}
    </View>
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
        {SOURCES.map((x) => (
          <Chip key={x} label={x} selected={about.source === x} onPress={() => pick(x)} />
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
      <QuestionHead title="Tell us about your team" />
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
  ask: { flex: 1, justifyContent: 'space-between', paddingTop: 28 },
  hero: { alignItems: 'center', gap: 14 },
  progress: { flexDirection: 'row', gap: 5, height: 3, marginBottom: 6, width: '100%', maxWidth: 480, alignSelf: 'center' },
  segment: { flex: 1, height: 3, borderRadius: 2, overflow: 'hidden' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center', paddingVertical: 24 },
  chipsLeft: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { minHeight: 96, borderRadius: radius.lg, padding: 16, borderWidth: StyleSheet.hairlineWidth, textAlignVertical: 'top' },
});
