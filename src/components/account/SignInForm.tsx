import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Linking, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';

import { TentTile } from '@/components/brand/TentMark';
import { Button, T, TextField } from '@/components/ui';
import { AppleLogo, GitHubLogo, GoogleLogo } from '@/components/brand/ProviderLogos';
import { config } from '@/lib/config';
import { appleSignInAvailable, sendEmailCode, signInWithApple, signInWithGitHub, signInWithGoogle, verifyEmailCode } from '@/services/auth';
import { myProfile } from '@/services/social';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, type as typeScale } from '@/theme/tokens';

// No line height on a text box: iOS draws its text lower than the box's middle with one.
const { lineHeight: _codeLine, ...codeType } = typeScale.title1;

/** The user closed Apple's, Google's or GitHub's sheet: not an error worth a toast. */
const cancelled = (e: unknown) => {
  const code = (e as { code?: string })?.code;
  return code === 'ERR_REQUEST_CANCELED' || code === 'ERR_CANCELED';
};

/**
 * Apple, Google, GitHub or an emailed code, the same everywhere: the signup wall on first launch and the sign-in sheet.
 * Calls onSignedIn with whether the account already has an @username. With `art`, the picture fills the
 * top of the screen and the words and buttons sit together at the bottom, in thumb reach.
 */
export function SignInForm({
  title,
  sub,
  footer = 'Tentey is free and open source.',
  art,
  onSignedIn,
}: {
  title: string;
  sub: string;
  footer?: string;
  art?: ReactNode;
  onSignedIn: (hasUsername: boolean) => void;
}) {
  const { colors } = useTheme();
  // Small phones (iPhone SE, mini): a smaller headline so the picture still has room.
  const short = useWindowDimensions().height < 760;
  // Sign in with Apple sits alongside Google and GitHub (App Store Guideline 4.8).
  const [apple, setApple] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  /** The email field stays tucked away until they ask for it, so the first screen never opens a keyboard. */
  const [byEmail, setByEmail] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void appleSignInAvailable().then(setApple);
  }, []);

  const done = async (how: () => Promise<unknown>) => {
    Keyboard.dismiss();
    setBusy(true);
    try {
      if (!(await how())) return;
      const username = (await myProfile().catch(() => null))?.username;
      onSignedIn(Boolean(username));
    } catch (e) {
      if (!cancelled(e)) toast(e instanceof Error ? e.message : 'Couldn’t sign in', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return;
    Keyboard.dismiss();
    setBusy(true);
    try {
      await sendEmailCode(email.trim());
      setSent(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t send the code', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={art ? styles.split : { gap: 32 }}>
      {art && !sent && !byEmail ? <FitArt>{art}</FitArt> : null}
      <View style={{ gap: short ? 18 : 24 }}>
      <View style={art ? styles.heroLeft : styles.hero}>
        {art ? null : <TentTile size={64} />}
        <T variant={art && !short ? 'serifHero' : 'serifTitle'} align={art ? 'left' : 'center'}>
          {sent ? 'Check your email' : title}
        </T>
        {sent || sub ? (
          <T variant="callout" tone="secondary" align={art ? 'left' : 'center'} style={{ maxWidth: 320 }}>
            {sent ? `Enter the code sent to ${email.trim()}.` : sub}
          </T>
        ) : null}
      </View>

      {sent ? (
        <View style={{ gap: 12 }}>
          <TextInput
            value={code}
            onChangeText={(t) => {
              const next = t.replace(/\D/g, '').slice(0, 6);
              setCode(next);
              // Six digits in (typed or filled from Mail): verify straight away and put the keyboard away.
              if (next.length === 6 && !busy) void done(() => verifyEmailCode(email.trim(), next));
            }}
            placeholder="000000"
            placeholderTextColor={colors.textTertiary}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoFocus
            style={[codeType, styles.code, { color: colors.text, backgroundColor: colors.surface }]}
          />
          <Button label="Verify" loading={busy} disabled={code.length !== 6} onPress={() => void done(() => verifyEmailCode(email.trim(), code))} />
          <Button label="Use a different email" variant="ghost" onPress={() => (setSent(false), setCode(''))} />
          <Button label="Resend the code" variant="ghost" disabled={busy} onPress={() => void sendCode()} />
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {byEmail ? null : (
            <>
          {apple ? (
            <>
              <Button label="Continue with Apple" icon={<AppleLogo color={colors.onAccent} />} disabled={busy} onPress={() => void done(signInWithApple)} />
              {/* Side by side so the picture above still fits on small iPhones. */}
              <View style={styles.pair}>
                <Button label="Google" accessibilityLabel="Continue with Google" icon={<GoogleLogo />} variant="secondary" disabled={busy} onPress={() => void done(signInWithGoogle)} style={styles.half} />
                <Button label="GitHub" accessibilityLabel="Continue with GitHub" icon={<GitHubLogo color={colors.text} />} variant="secondary" disabled={busy} onPress={() => void done(signInWithGitHub)} style={styles.half} />
              </View>
            </>
          ) : (
            <>
              <Button label="Continue with Google" icon={<GoogleLogo />} disabled={busy} onPress={() => void done(signInWithGoogle)} />
              <Button label="Continue with GitHub" icon={<GitHubLogo color={colors.text} />} variant="secondary" disabled={busy} onPress={() => void done(signInWithGitHub)} />
            </>
          )}
            </>
          )}
{byEmail ? (
            <Animated.View entering={FadeInDown.duration(260)} style={{ gap: 10, marginTop: 6 }}>
              <TextField
                value={email}
                onChangeText={setEmail}
                placeholder="you@company.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
                returnKeyType="send"
                autoFocus
                onSubmitEditing={() => void sendCode()}
                style={[styles.input, { borderColor: colors.border }]}
              />
              <Button label="Email me a code" loading={busy} disabled={!/^\S+@\S+\.\S+$/.test(email.trim())} onPress={() => void sendCode()} />
              <Button label="Back" variant="ghost" onPress={() => (Keyboard.dismiss(), setByEmail(false))} />
            </Animated.View>
          ) : (
            <Animated.View entering={FadeIn.duration(200)}>
              <Button label="Continue with email" variant="ghost" size={short ? 'md' : 'lg'} disabled={busy} onPress={() => setByEmail(true)} />
            </Animated.View>
          )}
        </View>
      )}

      <T variant="caption" tone="tertiary" align="center" style={{ maxWidth: 310, alignSelf: 'center' }}>
        {footer} By continuing you agree to the{' '}
        <T variant="caption" style={styles.link} onPress={() => void Linking.openURL(config.links.terms)} accessibilityRole="link">
          Terms
        </T>{' '}
        and{' '}
        <T variant="caption" style={styles.link} onPress={() => void Linking.openURL(config.links.privacy)} accessibilityRole="link">
          Privacy Policy
        </T>
        .
      </T>
      </View>
    </View>
  );
}

/** The art is drawn ART_HEIGHT tall; this scales it down to whatever space the screen has left. */
const ART_HEIGHT = 318;
function FitArt({ children }: { children: ReactNode }) {
  const [room, setRoom] = useState(0);
  const scale = Math.min(1, room / ART_HEIGHT);
  return (
    <View style={styles.art} onLayout={(e) => setRoom(e.nativeEvent.layout.height)}>
      {/* Too little room to read it (tiny screens, big text): leave the space empty rather than squash it. */}
      {scale >= 0.4 ? (
        // Absolutely placed, so the art takes only the space that's left and never pushes the buttons down.
        <View style={{ position: 'absolute', left: 0, right: 0, top: (room - ART_HEIGHT) / 2, height: ART_HEIGHT, transform: [{ scale }] }}>{children}</View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 12 },
  heroLeft: { gap: 10 },
  link: { textDecorationLine: 'underline' },
  pair: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, paddingHorizontal: 12 },
  split: { flex: 1, justifyContent: 'flex-end', gap: 16 },
  art: { flex: 1, minHeight: 0 },
  // Same height and shape as the buttons around it.
  input: { height: 58, borderRadius: radius.pill, paddingHorizontal: 22, borderWidth: StyleSheet.hairlineWidth },
  code: { borderRadius: 14, paddingVertical: 14, textAlign: 'center', letterSpacing: 10 },
  or: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 8 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
});
