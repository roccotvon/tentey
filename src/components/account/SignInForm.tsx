import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { TentTile } from '@/components/brand/TentMark';
import { Button, T } from '@/components/ui';
import { AppleLogo, GitHubLogo, GoogleLogo } from '@/components/brand/ProviderLogos';
import { appleSignInAvailable, sendEmailCode, signInWithApple, signInWithGitHub, signInWithGoogle, verifyEmailCode } from '@/services/auth';
import { myProfile } from '@/services/social';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, type as typeScale } from '@/theme/tokens';

/** The user closed Apple's or Google's sheet: not an error worth a toast. */
const cancelled = (e: unknown) => {
  const code = (e as { code?: string })?.code;
  return code === 'ERR_REQUEST_CANCELED' || code === 'ERR_CANCELED';
};

/**
 * Apple, Google or an emailed code, the same everywhere: the signup wall on first launch and the sign-in sheet.
 * Calls onSignedIn with whether the account already has an @username.
 */
export function SignInForm({
  title,
  sub,
  footer = 'Tentey is free and open source.',
  onSignedIn,
}: {
  title: string;
  sub: string;
  footer?: string;
  onSignedIn: (hasUsername: boolean) => void;
}) {
  const { colors } = useTheme();
  const [apple, setApple] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void appleSignInAvailable().then(setApple);
  }, []);

  const done = async (how: () => Promise<unknown>) => {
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
    <View style={{ gap: 32 }}>
      <View style={styles.hero}>
        <TentTile size={64} />
        <T variant="serifTitle" align="center">
          {sent ? 'Check your email' : title}
        </T>
        <T variant="callout" tone="secondary" align="center" style={{ maxWidth: 300 }}>
          {sent ? `Enter the 6-digit code sent to ${email.trim()}.` : sub}
        </T>
      </View>

      {sent ? (
        <View style={{ gap: 12 }}>
          <TextInput
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            placeholderTextColor={colors.textTertiary}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoFocus
            style={[typeScale.title1, styles.code, { color: colors.text, backgroundColor: colors.surface }]}
          />
          <Button label="Verify" loading={busy} disabled={code.length !== 6} onPress={() => void done(() => verifyEmailCode(email.trim(), code))} />
          <Button label="Use a different email" variant="ghost" onPress={() => (setSent(false), setCode(''))} />
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {apple ? <Button label="Continue with Apple" icon={<AppleLogo color={colors.onAccent} />} disabled={busy} onPress={() => void done(signInWithApple)} /> : null}
          <Button label="Continue with Google" icon={<GoogleLogo />} variant={apple ? 'secondary' : 'primary'} disabled={busy} onPress={() => void done(signInWithGoogle)} />
          <Button label="Continue with GitHub" icon={<GitHubLogo color={colors.text} />} variant="secondary" disabled={busy} onPress={() => void done(signInWithGitHub)} />
          <View style={styles.or}>
            <View style={[styles.rule, { backgroundColor: colors.border }]} />
            <T variant="caption" tone="tertiary">
              or
            </T>
            <View style={[styles.rule, { backgroundColor: colors.border }]} />
          </View>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="you@company.com"
            placeholderTextColor={colors.textTertiary}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            onSubmitEditing={() => void sendCode()}
            style={[typeScale.body, styles.input, { color: colors.text, backgroundColor: colors.surface }]}
          />
          <Button label="Email me a code" variant="secondary" loading={busy} disabled={!/^\S+@\S+\.\S+$/.test(email.trim())} onPress={() => void sendCode()} />
        </View>
      )}

      <T variant="caption" tone="tertiary" align="center" style={{ maxWidth: 300, alignSelf: 'center' }}>
        {footer}
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: 12 },
  // Same height and shape as the buttons around it.
  input: { height: 58, borderRadius: radius.pill, paddingHorizontal: 22 },
  code: { borderRadius: 14, paddingVertical: 14, textAlign: 'center', letterSpacing: 10 },
  or: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 8 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
});
