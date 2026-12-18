import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

import { Button, Group, PageHeader, Row, Segmented, SheetScreen, T, Toggle } from '@/components/ui';
import { AtSign, Bell, Brain, CalendarClock, CalendarDays, ImagePlus, Info, Lock, LogOut, Mail, MessageSquareText, Mic, Shield, Sparkles, Trash2, UserRound } from '@/components/ui/icons';
import { canLock, unlock } from '@/features/lock/AppLock';
import { record, stopListening, useListener } from '@/features/listen/listener';
import { config } from '@/lib/config';
import { askText } from '@/lib/menu';
import { signOut, useAuth } from '@/services/auth';
import { ConnectAccounts } from '@/components/accounts/ConnectAccounts';
import { useMyPhoto } from '@/components/account/ProfilePhoto';
import { PersonAvatar } from '@/components/teams/PersonAvatar';
import { pickShare } from '@/components/calendar/FindTimeSharing';
import { SHARE_LABEL } from '@/services/freeBusy';
import { useCalendar, useCalendarsOn } from '@/services/calendar';
import { notifyPermission, syncSmartAlerts } from '@/services/notify';
import { AI_DISCLOSURE, serverHas } from '@/services/cloud';
import { phoneLinkCode, phoneLinkStatus, phoneUnlink } from '@/services/social';
import { useChat, useNotes, useSegments } from '@/state/notes';
import { useSettings, type ThemePref } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { alert, menu } from '@/lib/dialog';

const TEXT_NUMBER = process.env.EXPO_PUBLIC_SENDBLUE_NUMBER ?? '';

/** "Text Tentey" only shows once texting is set up on the server. */
function TextAgainIfReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void serverHas('texting').then(setReady);
  }, []);
  // It needs Tentey's number in this build too, or there'd be nothing to text.
  return ready && TEXT_NUMBER ? <TextAgain /> : null;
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
  const photo = useMyPhoto();
  const s = useSettings();
  const on = useListener((x) => x.run > 0);
  const calendars = useCalendar((x) => x.calendars);
  const calendarsOn = useCalendarsOn();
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
    // Turning smart alerts on or off takes effect now, not at the next calendar load.
    if (key === 'smart') void syncSmartAlerts();
  };

  const wipe = () =>
    alert('Delete all your notes?', 'Every note is deleted from this phone and your account, with its recording and transcript, and your chats with Tentey are cleared. Notes you shared in a team stay there. This can’t be undone.', [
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

  const writable = calendars.filter((c) => c.writable);
  const target = writable.find((c) => c.id === s.defaultCalendarId);

  return (
    <SheetScreen gap={24}>
      <PageHeader close title="Settings" />

      <Group title="Account" index={0}>
        {user ? (
          <>
            <Row icon={UserRound} label={s.name || 'Your name'} detail={user.email ?? undefined} onPress={() => router.push('/username')} />
            <Row icon={AtSign} label="Username" detail={s.username ? `@${s.username}` : 'Choose one'} onPress={() => router.push('/username')} />
            <Row icon={ImagePlus} label="Profile photo" right={<PersonAvatar person={photo.mine} name={photo.name} size={30} />} onPress={photo.menu} last />
          </>
        ) : (
          <Row icon={UserRound} label="Sign in" onPress={() => router.push('/sign-in')} last />
        )}
      </Group>

      <Group title="Taking notes" footer="Audio is sent to be transcribed and written up, then deleted. Your notes stay on your phone and in your private cloud copy." index={1}>
        <Row icon={Mic} label="Listening" right={<Toggle value={on} onChange={(v) => void (v ? record('always') : stopListening())} label="Listening" />} />
        <Row icon={Brain} label="Memory" detail={String(memories)} onPress={() => router.push('/memories')} />
        <Row
          label="Folders"
          detail={String(s.folders.length)}
          onPress={() => askText('New folder', (name) => !s.folders.some((f) => f.toLowerCase() === name.toLowerCase()) && s.set({ folders: [...s.folders, name] }))}
        />
        <Row label="Names and words" detail={String(s.vocabulary.length)} onPress={() => askText('A name or word Tentey should spell your way', (w) => s.set({ vocabulary: [...new Set([...s.vocabulary, w])] }))} last />
      </Group>

      <Group title="Notifications" footer="Smart alerts: a morning brief of your meetings and what's due, what you said last time before a meeting you've had before, and a heads-up 30 minutes before an event with a place." index={2}>
        <Row icon={Bell} label="Before meetings" right={<Toggle value={s.notify.meetings} onChange={(v) => void setNotify('meetings', v)} label="Before meetings" />} />
        <Row label="When notes are ready" right={<Toggle value={s.notify.notes} onChange={(v) => void setNotify('notes', v)} label="When notes are ready" />} />
        <Row label="Action item reminders" right={<Toggle value={s.notify.reminders} onChange={(v) => void setNotify('reminders', v)} label="Action item reminders" />} />
        <Row label="Evening digest" right={<Toggle value={s.notify.digest} onChange={(v) => void setNotify('digest', v)} label="Evening digest" />} />
        <Row label="Smart alerts" right={<Toggle value={s.notify.smart !== false} onChange={(v) => void setNotify('smart', v)} label="Smart alerts" />} last />
      </Group>

      <Group title="Calendar and email" footer="Tentey shows your meetings, adds or moves events when you ask, and sends follow-ups from your address. It can never read your inbox. Sign-ins stay on this phone." index={3}>
        <ConnectAccounts bare />
        {user ? <Row icon={CalendarClock} label="Who can find a time with you" detail={SHARE_LABEL[s.freeBusy]} onPress={pickShare} last /> : null}
      </Group>

      {calendarsOn && calendars.length ? (
        <Group title="Shown calendars" index={3}>
          {writable.length ? (
            <Row
              icon={CalendarDays}
              label="New events go to"
              detail={target?.title ?? 'Tentey picks'}
              onPress={() =>
                menu(
                  [{ label: 'Tentey picks', onPress: () => s.set({ defaultCalendarId: '' }) }, ...writable.map((c) => ({ label: `${c.title} · ${c.source}`, onPress: () => s.set({ defaultCalendarId: c.id }) }))],
                  'New events go to',
                )
              }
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
        </Group>
      ) : null}

      {user ? <TextAgainIfReady /> : null}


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

      <Group title="Privacy and support" footer={`Your notes are only readable by your account. Team threads are visible only to the people in them. ${AI_DISCLOSURE}`} index={6}>
        <Row icon={Sparkles} label="Use Tentey’s AI" right={<Toggle value={s.aiConsent} onChange={(aiConsent) => s.set({ aiConsent })} label="Use Tentey’s AI" />} />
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
        <Row icon={Trash2} label="Delete all notes" onPress={wipe} />
        <Row icon={Shield} label="Privacy policy" onPress={() => void Linking.openURL(config.links.privacy)} />
        <Row icon={Info} label="Terms" onPress={() => void Linking.openURL(config.links.terms)} />
        <Row icon={Mail} label="Contact support" onPress={() => void Linking.openURL(`mailto:${config.links.supportEmail}`)} last={!user} />
        {user ? <Row icon={LogOut} label="Sign out" onPress={() => void signOut().then(() => router.replace('/onboarding'))} /> : null}
        {user ? <Row icon={Trash2} label="Delete account" onPress={() => router.push('/delete-account')} last /> : null}
      </Group>

      <T variant="caption" tone="tertiary" align="center">
        Tentey listens only when you turn it on.
      </T>
    </SheetScreen>
  );
}
