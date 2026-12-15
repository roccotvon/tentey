import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Linking, View } from 'react-native';

import { Button, Group, PageHeader, Row, Segmented, SheetScreen, T, Toggle } from '@/components/ui';
import { AtSign, Bell, Brain, CalendarDays, Info, Lock, LogOut, Mail, MessageSquareText, Mic, Shield, Sparkles, Trash2, UserRound } from '@/components/ui/icons';
import { canLock, unlock } from '@/features/lock/AppLock';
import { startListening, stopListening, useListener } from '@/features/listen/listener';
import { config } from '@/lib/config';
import { askText } from '@/lib/menu';
import { deleteAccount, signOut, useAuth } from '@/services/auth';
import { connectDeviceCalendars, useCalendar } from '@/services/calendar';
import { notifyPermission } from '@/services/notify';
import { connectMail, disconnectMail, loadMailAccounts, mailReady, providerName, useMail, type MailProvider } from '@/services/mail';
import { claudeLinkStatus, makeClaudeLink, phoneLinkCode, phoneLinkStatus, phoneUnlink, removeClaudeLink } from '@/services/social';
import { useChat, useNotes, useSegments } from '@/state/notes';
import { useSettings, type ThemePref } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

const TEXT_NUMBER = process.env.EXPO_PUBLIC_SENDBLUE_NUMBER ?? '';

/** Connect Claude: a private link that lets Claude (or any MCP app) read your notes. */
function ConnectClaude() {
  const [status, setStatus] = useState<{ on: boolean; lastUsed: string | null } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void claudeLinkStatus()
        .then(setStatus)
        .catch(() => {});
    }, []),
  );

  const make = async () => {
    setBusy(true);
    try {
      const url = await makeClaudeLink();
      setLink(url);
      setStatus({ on: true, lastUsed: null });
      await Clipboard.setStringAsync(url);
      toast('Link copied');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t make a link', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Group title="Connect Claude" footer="Claude can search and read your notes, read-only. The link is private: anyone with it can read your notes, so only paste it into your own Claude. Making a new link turns the old one off.">
      {link ? (
        <View style={{ paddingVertical: 14, gap: 10 }}>
          <T variant="footnote" weight="600">
            Your link is copied. In Claude:
          </T>
          {['Open Settings › Connectors', 'Tap Add custom connector', 'Name it Tentey and paste the link'].map((s, i) => (
            <T key={s} variant="footnote" tone="secondary">
              {i + 1}. {s}
            </T>
          ))}
          <Button label="Copy link again" size="sm" variant="secondary" style={{ alignSelf: 'flex-start' }} onPress={() => void Clipboard.setStringAsync(link).then(() => toast('Link copied'))} />
        </View>
      ) : null}
      {status?.on ? (
        <>
          <Row icon={Sparkles} label="Claude can read your notes" detail={status.lastUsed ? `Used ${new Date(status.lastUsed).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : 'Not used yet'} />
          {!link ? <Row label="Make a new link" onPress={() => void make()} /> : null}
          <Row label="Turn off" onPress={() => void removeClaudeLink().then(() => (setStatus({ on: false, lastUsed: null }), setLink(null)))} last />
        </>
      ) : (
        <Row icon={Sparkles} label={busy ? 'Making your link…' : 'Get your Claude link'} onPress={() => void make()} last />
      )}
    </Group>
  );
}

function EmailAccounts() {
  const accounts = useMail((s) => s.accounts);
  useFocusEffect(
    useCallback(() => {
      void loadMailAccounts();
    }, []),
  );
  const providers = (['google', 'microsoft'] as MailProvider[]).filter((p) => accounts[p] || mailReady(p));
  if (!providers.length) return null;
  const connect = (p: MailProvider) =>
    void connectMail(p)
      .then((email) => email && toast(`Connected ${email}`))
      .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t connect', { tone: 'warn' }));
  const disconnect = (p: MailProvider) =>
    Alert.alert(`Disconnect ${providerName(p)}?`, 'Tentey won’t be able to send from it until you connect it again.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Disconnect', style: 'destructive', onPress: () => void disconnectMail(p) },
    ]);
  return (
    <Group title="Email" footer="Send follow-ups and meeting invites from your own address. Tentey can send mail but never read your inbox, and the sign-in stays on this phone.">
      {providers.map((p, i) =>
        accounts[p] ? (
          <Row key={p} icon={Mail} label={accounts[p]!} detail={providerName(p)} onPress={() => disconnect(p)} last={i === providers.length - 1} />
        ) : (
          <Row key={p} icon={Mail} label={`Connect ${providerName(p)}`} onPress={() => connect(p)} last={i === providers.length - 1} />
        ),
      )}
    </Group>
  );
}

function TextAgain() {
  const { colors } = useTheme();
  const textRecaps = useSettings((s) => s.textRecaps);
  const set = useSettings((s) => s.set);
  const [status, setStatus] = useState<{ linked: boolean; last4: string | null } | null>(null);
  const [code, setCode] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void phoneLinkStatus()
        .then(setStatus)
        .catch(() => {});
    }, []),
  );

  const link = async () => {
    try {
      setCode(await phoneLinkCode());
      if (TEXT_NUMBER) void Linking.openURL(`sms:${TEXT_NUMBER}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t make a code', { tone: 'warn' });
    }
  };

  return (
    <Group
      title="Text Tentey"
      footer="Text Tentey questions about your notes from Messages, and get your meeting recaps by iMessage."
    >
      {status?.linked ? (
        <>
          <Row icon={MessageSquareText} label="Linked phone" detail={`•••• ${status.last4 ?? ''}`} />
          <Row label="Text me my recaps" right={<Toggle value={textRecaps} onChange={(v) => set({ textRecaps: v })} label="Text me my recaps" />} />
          <Row label="Unlink this phone" onPress={() => void phoneUnlink().then(() => setStatus({ linked: false, last4: null }))} last />
        </>
      ) : code ? (
        <View style={{ paddingVertical: 14, gap: 6 }}>
          <T variant="footnote" tone="secondary">
            Text this code to {TEXT_NUMBER || 'Tentey’s number'} within 15 minutes:
          </T>
          <T variant="serifTitle" selectable style={{ letterSpacing: 6 }}>
            {code}
          </T>
          <Button label="I sent it" size="sm" variant="secondary" style={{ alignSelf: 'flex-start' }} onPress={() => void phoneLinkStatus().then(setStatus)} />
          <T variant="caption" tone="tertiary" style={{ color: colors.textTertiary }}>
            Messaging rates may apply.
          </T>
        </View>
      ) : (
        <Row icon={MessageSquareText} label="Link your phone" onPress={() => void link()} last />
      )}
    </Group>
  );
}

export default function Settings() {
  const { user } = useAuth();
  const s = useSettings();
  const on = useListener((x) => x.run > 0);
  const calendars = useCalendar((x) => x.calendars);
  const calStatus = useCalendar((x) => x.status);
  const calendarsOn = calStatus === 'granted';
  const memories = useNotes((x) => x.memories.length);

  const toggleCalendar = (id: string, v: boolean) => {
    const hidden = new Set(s.hiddenCalendars);
    if (v) hidden.delete(id);
    else hidden.add(id);
    s.set({ hiddenCalendars: [...hidden] });
  };

  const setNotify = async (key: keyof typeof s.notify, v: boolean) => {
    if (v && (await notifyPermission(true)) !== 'granted') {
      toast('Allow notifications for Tentey in iPhone Settings', { tone: 'warn' });
      return;
    }
    s.set({ notify: { ...s.notify, [key]: v } });
  };

  const wipe = () =>
    Alert.alert('Delete all notes?', 'Every note, memory and chat on this phone is removed. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete all',
        style: 'destructive',
        onPress: () => {
          useNotes.getState().clear();
          useSegments.getState().clear();
          useChat.getState().clear();
          toast('All notes deleted');
        },
      },
    ]);

  const removeAccount = () =>
    Alert.alert('Delete your account?', 'Your account, your synced notes, teams you run and your profile are deleted. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete account',
        style: 'destructive',
        onPress: async () => {
          try {
            await stopListening();
            await deleteAccount();
            toast('Account deleted');
          } catch (e) {
            toast(e instanceof Error ? e.message : 'Couldn’t delete the account', { tone: 'warn' });
          }
        },
      },
    ]);

  const writable = calendars.filter((c) => c.writable);
  const target = writable.find((c) => c.id === s.defaultCalendarId);

  return (
    <SheetScreen gap={24}>
      <PageHeader close title="Settings" />

      <Group title="Account" index={0}>
        {user ? (
          <>
            <Row icon={UserRound} label={s.name || 'Your name'} detail={user.email ?? undefined} onPress={() => router.push('/username')} />
            <Row icon={AtSign} label="Username" detail={s.username ? `@${s.username}` : 'Choose one'} onPress={() => router.push('/username')} last />
          </>
        ) : (
          <Row icon={UserRound} label="Sign in" onPress={() => router.push('/sign-in')} last />
        )}
      </Group>

      <Group title="Taking notes" footer="Audio is sent to be transcribed and written up, then deleted. Your notes stay on your phone and in your private cloud copy." index={1}>
        <Row icon={Mic} label="Listening" right={<Toggle value={on} onChange={(v) => void (v ? startListening() : stopListening())} label="Listening" />} />
        <Row icon={Brain} label="Memory" detail={String(memories)} onPress={() => router.push('/memories')} />
        <Row
          label="Folders"
          detail={String(s.folders.length)}
          onPress={() => askText('New folder', (name) => !s.folders.some((f) => f.toLowerCase() === name.toLowerCase()) && s.set({ folders: [...s.folders, name] }))}
        />
        <Row label="Names and words" detail={String(s.vocabulary.length)} onPress={() => askText('A name or word Tentey should spell your way', (w) => s.set({ vocabulary: [...new Set([...s.vocabulary, w])] }))} last />
      </Group>

      <Group title="Notifications" index={2}>
        <Row icon={Bell} label="Before meetings" right={<Toggle value={s.notify.meetings} onChange={(v) => void setNotify('meetings', v)} label="Before meetings" />} />
        <Row label="When notes are ready" right={<Toggle value={s.notify.notes} onChange={(v) => void setNotify('notes', v)} label="When notes are ready" />} />
        <Row label="Action item reminders" right={<Toggle value={s.notify.reminders} onChange={(v) => void setNotify('reminders', v)} label="Action item reminders" />} />
        <Row label="Evening digest" right={<Toggle value={s.notify.digest} onChange={(v) => void setNotify('digest', v)} label="Evening digest" />} last />
      </Group>

      <Group
        title="Calendars"
        footer="Every calendar on this iPhone shows up, including Google and Outlook accounts added in Settings › Apps › Calendar › Calendar Accounts. Tentey can add, move and delete events in calendars that allow it, and puts each new one on the calendar it belongs on."
        index={3}
      >
        {calendarsOn ? (
          <>
            {writable.length ? (
              <Row
                icon={CalendarDays}
                label="New events go to"
                detail={target?.title ?? 'Tentey picks'}
                onPress={() => {
                  // Tentey picks, then each calendar in turn.
                  const order = ['', ...writable.map((c) => c.id)];
                  s.set({ defaultCalendarId: order[(order.indexOf(s.defaultCalendarId) + 1) % order.length] ?? '' });
                }}
              />
            ) : null}
            {calendars.map((c, i) => (
              <Row
                key={c.id}
                label={c.title}
                detail={c.source}
                right={<Toggle value={!s.hiddenCalendars.includes(c.id)} onChange={(v) => toggleCalendar(c.id, v)} label={`Show ${c.title}`} />}
                last={i === calendars.length - 1}
              />
            ))}
          </>
        ) : (
          <Row icon={CalendarDays} label="Connect calendars" detail={calStatus === 'denied' ? 'Off in iPhone Settings' : undefined} onPress={() => void connectDeviceCalendars()} last />
        )}
      </Group>

      {user ? <TextAgain /> : null}

      <EmailAccounts />
      {user ? <ConnectClaude /> : null}

      <Group title="Appearance" index={5}>
        <View style={{ paddingVertical: 12 }}>
          <Segmented<ThemePref>
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'system', label: 'Auto' },
            ]}
            value={s.theme}
            onChange={(theme) => s.set({ theme })}
            accessibilityLabel="Appearance"
          />
        </View>
        <Row label="Haptics" right={<Toggle value={s.haptics} onChange={(haptics) => s.set({ haptics })} label="Haptics" />} last />
      </Group>

      <Group title="Privacy and support" footer="Your notes are only readable by your account. Team threads are visible only to the people in them." index={6}>
        <Row
          icon={Lock}
          label="Lock with Face ID"
          right={
            <Toggle
              value={s.appLock}
              onChange={async (v) => {
                if (v && !(await canLock())) return toast('Set up Face ID or a passcode on this iPhone first', { tone: 'warn' });
                if (await unlock(v ? 'Turn on the lock' : 'Turn off the lock')) s.set({ appLock: v });
              }}
              label="Lock with Face ID"
            />
          }
        />
        <Row icon={Trash2} label="Delete all notes on this phone" onPress={wipe} />
        <Row icon={Shield} label="Privacy policy" onPress={() => void Linking.openURL(config.links.privacy)} />
        <Row icon={Info} label="Terms" onPress={() => void Linking.openURL(config.links.terms)} />
        <Row icon={Mail} label="Contact support" onPress={() => void Linking.openURL(`mailto:${config.links.supportEmail}`)} last={!user} />
        {user ? <Row icon={LogOut} label="Sign out" onPress={() => void signOut().then(() => router.replace('/onboarding'))} /> : null}
        {user ? <Row icon={Trash2} label="Delete account" onPress={removeAccount} last /> : null}
      </Group>

      <T variant="caption" tone="tertiary" align="center">
        Tentey listens only when you turn it on.
      </T>
    </SheetScreen>
  );
}
