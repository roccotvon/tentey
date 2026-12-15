import type { Session } from '@supabase/supabase-js';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '../components/Button';
import { Fade } from '../components/Fade';
import { Field } from '../components/Field';
import {
  isConfigured,
  sendEmailCode,
  signOut,
  verifyEmailCode,
} from '../lib/supabase';
import { color, space, type } from '../theme';

type Props = { session: Session | null; active: boolean };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function messageFor(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/expired|invalid/i.test(text))
    return 'That code did not work. Check it, or send a new one.';
  if (/rate|too many|security purposes/i.test(text))
    return 'Please wait a minute before asking for another code.';
  if (/network|fetch/i.test(text))
    return 'Could not reach Tentey. Check your connection.';
  return text || 'Something went wrong. Try again.';
}

export function SignInPane({ session, active }: Props) {
  if (session) return <Account email={session.user.email ?? 'Signed in'} />;
  return <SignIn active={active} />;
}

function SignIn({ active }: { active: boolean }) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const emailRef = useRef<TextInput>(null);
  const codeRef = useRef<TextInput>(null);

  useEffect(() => {
    if (!active) return;
    const t = setTimeout(
      () => (step === 'email' ? emailRef : codeRef).current?.focus(),
      60,
    );
    return () => clearTimeout(t);
  }, [active, step]);

  const send = async () => {
    if (!EMAIL.test(email.trim())) {
      setError('Enter your email address.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendEmailCode(email);
      setNotice(`We sent a code to ${email.trim().toLowerCase()}.`);
      setCode('');
      setStep('code');
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (code.replace(/\s+/g, '').length < 6) {
      setError('Enter the code from the email.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await verifyEmailCode(email, code);
    } catch (e) {
      setError(messageFor(e));
      setBusy(false);
    }
  };

  const back = () => {
    setStep('email');
    setError(null);
    setNotice(null);
  };

  return (
    <View style={styles.pane}>
      <Text style={type.pageTitle} accessibilityRole="header">
        Sign in
      </Text>
      <Text style={[type.secondary, styles.lead]}>
        Use the email you use with Tentey on your phone.
      </Text>

      {!isConfigured ? (
        <Text style={[type.secondary, styles.lead]}>
          This build has no Supabase settings. Add them to desktop/.env and
          start it again.
        </Text>
      ) : (
        <View style={styles.steps}>
          <Fade visible={step === 'email'} style={StyleSheet.absoluteFill}>
            <Field
              ref={emailRef}
              label="Email"
              value={email}
              onChangeText={t => {
                setEmail(t);
                setError(null);
              }}
              placeholder="you@company.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              returnKeyType="send"
              onSubmitEditing={send}
              editable={!busy && step === 'email'}
            />
            <Button
              label="Email me a code"
              onPress={send}
              busy={busy && step === 'email'}
            />
          </Fade>

          <Fade visible={step === 'code'} style={StyleSheet.absoluteFill}>
            <Text style={[type.secondary, styles.notice]}>{notice}</Text>
            <Field
              ref={codeRef}
              label="Code"
              value={code}
              onChangeText={t => {
                setCode(t.replace(/[^0-9 ]/g, ''));
                setError(null);
              }}
              placeholder="123456"
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              maxLength={10}
              returnKeyType="go"
              onSubmitEditing={verify}
              editable={!busy && step === 'code'}
            />
            <View style={styles.row}>
              <Button
                label="Sign in"
                onPress={verify}
                busy={busy && step === 'code'}
              />
              <View style={styles.spacer} />
              <Button
                label="Send a new code"
                kind="quiet"
                onPress={send}
                disabled={busy}
              />
              <Button
                label="Use a different email"
                kind="quiet"
                onPress={back}
                disabled={busy}
              />
            </View>
          </Fade>
        </View>
      )}

      {/* Reserved space, so a message fades in without pushing anything. */}
      <View style={styles.messageSlot}>
        <Fade visible={!!error}>
          <Text
            style={[type.body, styles.error]}
            accessibilityLiveRegion="polite"
          >
            {error ?? ' '}
          </Text>
        </Fade>
      </View>
    </View>
  );
}

function Account({ email }: { email: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <View style={styles.pane}>
      <Text style={type.pageTitle} accessibilityRole="header">
        Account
      </Text>
      <Text style={[type.secondary, styles.lead]}>Signed in as {email}.</Text>
      <Text style={[type.small, styles.gap]}>
        Your session is kept in{' '}
        {Platform.OS === 'macos'
          ? 'your Mac’s Keychain'
          : 'the Windows Credential Locker'}
        .
      </Text>
      <Button
        label="Sign out"
        busy={busy}
        onPress={async () => {
          setBusy(true);
          try {
            await signOut();
          } finally {
            setBusy(false);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pane: { flex: 1, paddingHorizontal: 48, paddingTop: 48, maxWidth: 520 },
  lead: { marginTop: space.sm, marginBottom: space.xxl },
  steps: { height: 190 },
  notice: { marginBottom: space.lg },
  row: { flexDirection: 'row', alignItems: 'center' },
  spacer: { width: space.sm },
  messageSlot: { minHeight: 24, marginTop: space.lg },
  error: { color: color.danger },
  gap: { marginBottom: space.xl },
});
