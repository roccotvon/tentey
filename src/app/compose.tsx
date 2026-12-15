import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { LENGTHS, lengthLabel, Stepper } from '@/components/calendar/Stepper';
import { Button, Chip, PageHeader, PressableScale, SheetScreen, T, Toggle } from '@/components/ui';
import { CalendarDays, Mail, Sparkles } from '@/components/ui/icons';
import { addDays, fromDateKey, toDateKey } from '@/lib/time';
import { addEvent, lastPlacement } from '@/services/calendar';
import { draftEmail, explain } from '@/services/cloud';
import { connectMail, loadMailAccounts, mailReady, parseAddresses, providerName, sendEmail, useMail, type MailProvider } from '@/services/mail';
import { suggestContacts, useContacts } from '@/state/contacts';
import { useNotes } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { confirm } from '@/lib/dialog';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';

const PROVIDERS: MailProvider[] = ['google', 'microsoft'];

/**
 * Write and send an email from your own Gmail or Outlook. Opened from a note (Tentey drafts the
 * follow-up from it) or from an @draft reply in a team thread (subject and body come along).
 */
/** Next weekday at 10:00, a sensible first guess for a follow-up meeting. */
function nextSlot(): Date {
  const d = new Date();
  d.setDate(d.getDate() + (d.getDay() === 5 ? 3 : d.getDay() === 6 ? 2 : 1));
  d.setHours(10, 0, 0, 0);
  return d;
}

export default function Compose() {
  const params = useLocalSearchParams<{ noteId?: string; to?: string; subject?: string; body?: string; invite?: string; autosend?: string }>();
  const { colors } = useTheme();
  const note = useNotes((s) => (params.noteId ? s.notes.find((n) => n.id === params.noteId) : undefined));
  const updateNote = useNotes((s) => s.update);
  const me = useSettings((s) => s.name);
  const accounts = useMail((s) => s.accounts);
  const mailLoaded = useMail((s) => s.loaded);
  const [from, setFrom] = useState<MailProvider | null>(null);
  const [to, setTo] = useState(params.to ?? '');
  // Address book suggestions: people from this note first when the field is empty, else matches for what's being typed.
  useContacts((s) => s.contacts.length);
  const typedTo = parseAddresses(to);
  const lastBit = to.split(/[,;\s]+/).pop() ?? '';
  const suggestions = (() => {
    if (lastBit.includes('@') && typedTo.includes(lastBit.toLowerCase())) return [];
    if (lastBit) return suggestContacts(lastBit, typedTo);
    const fromNote = (note?.people ?? []).flatMap((p) => suggestContacts(p.split(' ')[0], typedTo, 1));
    return [...new Map([...fromNote, ...suggestContacts('', typedTo)].map((c) => [c.email, c])).values()].slice(0, 4);
  })();
  const pickContact = (email: string) => {
    const kept = to.slice(0, to.length - lastBit.length).replace(/[,;\s]+$/, '');
    setTo(`${kept ? `${kept}, ` : ''}${email}, `);
  };
  const [subject, setSubject] = useState(params.subject ?? '');
  const [body, setBody] = useState(params.body ?? '');
  const [drafting, setDrafting] = useState(false);
  // From a note, the AI draft replaces the quick template once (autosend waits for it).
  const [aiTried, setAiTried] = useState(!params.noteId);
  /** The last text Tentey put in: if the body differs, they've edited it. */
  const written = useRef(params.body ?? '');
  const bodyNow = useRef(body);
  bodyNow.current = body;
  const [sending, setSending] = useState(false);
  const [inviting, setInviting] = useState(params.invite === '1');
  const [meeting, setMeeting] = useState(note ? `Follow-up: ${note.title}` : 'Follow-up');
  const [start, setStart] = useState(nextSlot);
  const [minutes, setMinutes] = useState(30);
  const shiftDay = (n: number) =>
    setStart((d) => {
      const next = fromDateKey(addDays(toDateKey(d), n));
      next.setHours(d.getHours(), d.getMinutes(), 0, 0);
      return next;
    });

  useEffect(() => {
    void loadMailAccounts();
  }, []);
  useEffect(() => {
    if (!from) setFrom(PROVIDERS.find((p) => accounts[p]) ?? null);
  }, [accounts, from]);

  const edited = () => bodyNow.current.trim() !== '' && bodyNow.current !== written.current;
  const write = async (again = false) => {
    if (!note) return;
    if (again && edited() && !(await confirm('Write it again?', 'Tentey’s new draft replaces what you’ve changed.', 'Write it again'))) return;
    setDrafting(true);
    try {
      const d = await draftEmail({
        note: { title: note.title, summary: note.summary, people: note.people ?? [], blocks: note.blocks.map((b) => ({ type: b.type, text: b.text, done: 'done' in b ? Boolean(b.done) : undefined, due: 'due' in b && typeof b.due === 'string' ? b.due : undefined })) },
        sender: me,
      });
      // They started typing while it wrote: keep their words.
      if (!again && edited()) return;
      written.current = d.body;
      setSubject(d.subject);
      setBody(d.body);
    } catch (e) {
      toast(`Couldn’t write it: ${explain(e)}`, { tone: 'warn' });
    } finally {
      setDrafting(false);
      setAiTried(true);
    }
  };

  // Opened from a note: put in everyone from it we already have an address for.
  useEffect(() => {
    if (!note || to) return;
    const known = note.people.flatMap((p) => suggestContacts(p.split(' ')[0], [], 1).filter((c) => c.name.toLowerCase().startsWith(p.split(' ')[0].toLowerCase())));
    const emails = [...new Set(known.map((c) => c.email))];
    if (emails.length) setTo(`${emails.join(', ')}, `);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Opened from a note: the quick template shows at once, and Tentey writes the real one.
  useEffect(() => {
    if (note) void write();
    else setAiTried(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async (p: MailProvider) => {
    try {
      const email = await connectMail(p);
      if (email) {
        setFrom(p);
        toast(`Sending from ${email}`);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t connect', { tone: 'warn' });
    }
  };

  const send = async () => {
    if (!from) return;
    setSending(true);
    try {
      const invite = inviting ? { title: meeting.trim() || subject.trim(), start, minutes } : undefined;
      await sendEmail(from, { to: parseAddresses(to), subject: subject.trim(), body: body.trim(), invite });
      // Everyone you email is remembered, named after the person in the note when it's clearly them.
      for (const addr of parseAddresses(to)) {
        const first = addr.split('@')[0].split(/[._-]/)[0].toLowerCase();
        const person = note?.people.find((p) => p.split(' ')[0].toLowerCase() === first);
        useContacts.getState().remember(addr, person);
      }
      // Put it on your own calendar too, so it's on your schedule with everyone else's.
      if (invite) await addEvent({ title: invite.title, start, end: new Date(start.getTime() + minutes * 60_000), attendees: parseAddresses(to), notes: note ? `Follow-up to ${note.title}` : undefined }).catch(() => false);
      if (note) updateNote(note.id, { followUp: 'sent' });
      toast(invite ? (lastPlacement() ? `Sent. The invite is on your ${lastPlacement()!.calendar} calendar` : 'Sent, with the invite') : `Sent from ${accounts[from]}`);
      router.back();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t send', { tone: 'warn' });
    } finally {
      setSending(false);
    }
  };

  const [countdown, setCountdown] = useState<number | null>(null);
  const autoTried = useRef(false);
  const ready = Boolean(from && accounts[from] && parseAddresses(to).length && subject.trim() && body.trim());
  useEffect(() => {
    if (params.autosend !== '1' || autoTried.current || drafting || !aiTried || !body.trim()) return;
    autoTried.current = true;
    if (ready) setCountdown(5);
    else toast('Written. Add who it’s to, then send.');
  }, [params.autosend, drafting, aiTried, body, ready]);
  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      void send();
      return;
    }
    const t = setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown]);

  const available = PROVIDERS.filter((p) => accounts[p] || mailReady(p));
  const connected = PROVIDERS.some((p) => accounts[p]);

  // No account connected: follow-ups only go from your own email, so connect one first.
  if (mailLoaded && !connected) {
    return (
      <SheetScreen gap={16} stagger={false}>
        <PageHeader close title="Email" />
        <View style={[styles.connect, { backgroundColor: colors.surface }]}>
          <Mail size={22} color={colors.text} strokeWidth={1.8} />
          <T variant="headline">Connect your email to send</T>
          <T variant="callout" tone="secondary">
            Tentey sends from your own account, straight from your phone. It can send mail but never read it.
          </T>
          <View style={{ gap: 8, marginTop: 4 }}>
            {available.map((p) => (
              <Button key={p} label={`Connect ${providerName(p)}`} variant={p === 'google' ? 'primary' : 'secondary'} onPress={() => void connect(p)} />
            ))}
            {!available.length ? (
              <T variant="footnote" tone="tertiary">
                Email isn’t set up in this build yet.
              </T>
            ) : null}
          </View>
        </View>
      </SheetScreen>
    );
  }
  const input = [inputType.body, styles.input, { color: colors.text, backgroundColor: colors.surface }];

  return (
    <SheetScreen gap={14} stagger={false}>
      <PageHeader close title="Email" />

      <View style={{ gap: 8 }}>
        <T variant="footnote" tone="secondary" weight="500">
          From
        </T>
        <View style={styles.row}>
          {available.map((p) => {
            const on = from === p && Boolean(accounts[p]);
            return (
              <PressableScale
                key={p}
                haptic="tick"
                onPress={() => (accounts[p] ? setFrom(p) : void connect(p))}
                style={[styles.chip, { backgroundColor: on ? colors.accent : colors.surface }]}
                accessibilityLabel={accounts[p] ? `Send from ${accounts[p]}` : `Connect ${providerName(p)}`}
              >
                <Mail size={15} color={on ? colors.onAccent : colors.text} strokeWidth={1.8} />
                <T variant="subhead" weight="500" style={{ color: on ? colors.onAccent : colors.text }} numberOfLines={1}>
                  {accounts[p] ?? `Connect ${providerName(p)}`}
                </T>
              </PressableScale>
            );
          })}
          {!available.length ? (
            <T variant="footnote" tone="tertiary">
              Email isn’t set up in this build yet.
            </T>
          ) : null}
        </View>
      </View>

      <View style={{ gap: 8 }}>
        <TextInput value={to} onChangeText={setTo} placeholder="To: name@company.com" placeholderTextColor={colors.textTertiary} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" style={input} />
        {suggestions.length ? (
          <View style={styles.row}>
            {suggestions.map((c) => (
              <PressableScale key={c.email} haptic="tick" onPress={() => pickContact(c.email)} style={[styles.suggest, { backgroundColor: colors.surface }]} accessibilityLabel={`Send to ${c.name || c.email}`}>
                <T variant="subhead" weight="600" numberOfLines={1}>
                  {c.name || c.email}
                </T>
                {c.name ? (
                  <T variant="caption" tone="tertiary" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {c.email}
                  </T>
                ) : null}
              </PressableScale>
            ))}
          </View>
        ) : null}
      </View>
      <TextInput value={subject} onChangeText={setSubject} placeholder="Subject" placeholderTextColor={colors.textTertiary} maxLength={200} style={input} />
      <TextInput
        value={body}
        onChangeText={setBody}
        placeholder={drafting ? 'Tentey is writing it from your note…' : 'Write your email'}
        placeholderTextColor={colors.textTertiary}
        multiline
        textAlignVertical="top"
        style={[inputType.body, styles.body, { color: colors.text, backgroundColor: colors.surface }]}
      />
      <View style={[styles.invite, { backgroundColor: colors.surface }]}>
        <View style={styles.inviteTop}>
          <CalendarDays size={18} color={colors.text} strokeWidth={1.8} />
          <T variant="callout" weight="500" style={{ flex: 1 }}>
            Send a meeting invite
          </T>
          <Toggle value={inviting} onChange={setInviting} label="Send a meeting invite" />
        </View>
        {inviting ? (
          <View style={{ gap: 10 }}>
            <TextInput value={meeting} onChangeText={setMeeting} placeholder="Meeting title" placeholderTextColor={colors.textTertiary} maxLength={120} style={[inputType.body, styles.input, { color: colors.text, backgroundColor: colors.bg }]} />
            <Stepper label="Day" value={start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} onPrev={() => shiftDay(-1)} onNext={() => shiftDay(1)} />
            <Stepper label="Starts" value={start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} onPrev={() => setStart((d) => new Date(d.getTime() - 15 * 60_000))} onNext={() => setStart((d) => new Date(d.getTime() + 15 * 60_000))} />
            <View style={styles.row}>
              {LENGTHS.map((m) => (
                <Chip key={m} label={lengthLabel(m)} size="sm" selected={minutes === m} onPress={() => setMinutes(m)} />
              ))}
            </View>
          </View>
        ) : null}
      </View>
      {note ? <Button label={drafting ? 'Writing…' : 'Write it again from the note'} icon={<Sparkles size={15} color={colors.text} strokeWidth={1.8} />} variant="secondary" size="sm" loading={drafting} onPress={() => void write(true)} style={{ alignSelf: 'flex-start' }} /> : null}
      {countdown !== null ? (
        <View style={[styles.countdown, { backgroundColor: colors.surface }]}>
          <T variant="callout" weight="600" style={{ flex: 1 }}>
            Sending in {countdown}…
          </T>
          <Button label="Cancel" size="sm" variant="secondary" onPress={() => setCountdown(null)} />
        </View>
      ) : (
        <Button label={from && accounts[from] ? `Send from ${providerName(from)}` : 'Send'} loading={sending} disabled={!ready} onPress={() => void send()} />
      )}
      <T variant="caption" tone="tertiary" align="center">
        Sent from your own account, straight from your phone. Tentey can send mail but never read it.
      </T>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  input: { height: 50, borderRadius: 14, paddingHorizontal: 16 },
  body: { minHeight: 220, borderRadius: 14, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  suggest: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 12, borderRadius: 17, maxWidth: '100%' },
  invite: { borderRadius: 16, padding: 14, gap: 12 },
  connect: { borderRadius: 18, padding: 18, gap: 8 },
  countdown: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 56, paddingHorizontal: 16, borderRadius: 28 },
  inviteTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 38, paddingHorizontal: 14, borderRadius: 19, maxWidth: '100%' },
});
