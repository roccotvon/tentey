import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { AgentMark } from '@/components/teams/AgentMark';
import { PressableScale, T } from '@/components/ui';
import { CalendarDays, Check, FileText, Mail } from '@/components/ui/icons';
import type { AskEmail, ChangedEvent, SkillDraftOut } from '@/domain/types';
import { slugFor } from '@/features/skills/skills';
import { hasMail } from '@/features/followUp/start';
import { menu } from '@/lib/dialog';
import { connectMail, loadMailAccounts, mailReady, providerName, sendEmail, useMail, type MailProvider } from '@/services/mail';
import { useTeams } from '@/services/social';
import { useChat } from '@/state/notes';
import { useContacts } from '@/state/contacts';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

const SECONDS = 5;
const when = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

function Card({ children, dim }: { children: React.ReactNode; dim?: boolean }) {
  const { colors } = useTheme();
  return <Animated.View entering={FadeIn.duration(220)} style={[styles.card, { borderColor: colors.border, opacity: dim ? 0.6 : 1 }]}>{children}</Animated.View>;
}

/**
 * An email Tentey is sending for you: who, the subject and the first lines, then it goes after a
 * few seconds unless you tap Cancel. Without a connected account it asks to connect first.
 */
export function EmailCard({ messageId, e }: { messageId: string; e: AskEmail }) {
  const { colors } = useTheme();
  const accounts = useMail((s) => s.accounts);
  const from = (Object.keys(accounts) as MailProvider[])[0];
  const [left, setLeft] = useState(SECONDS);
  const sending = useRef(false);
  const set = (patch: Partial<AskEmail>) => {
    const m = useChat.getState().messages.find((x) => x.id === messageId);
    if (m?.email) useChat.getState().update(messageId, { email: { ...m.email, ...patch } });
  };

  useEffect(() => {
    if (e.status !== 'waiting' || !from) return;
    if (left <= 0) {
      if (sending.current) return;
      sending.current = true;
      void sendEmail(from, { to: [e.to], subject: e.subject, body: e.body })
        .then(() => {
          set({ status: 'sent' });
          useContacts.getState().remember(e.to);
        })
        .catch((err: unknown) => set({ status: 'failed', error: err instanceof Error ? err.message : 'Couldn’t send' }));
      return;
    }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left, e.status, from]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = async () => {
    const p: MailProvider | null = mailReady('google') ? 'google' : mailReady('microsoft') ? 'microsoft' : null;
    if (!p) return toast('Email isn’t set up in this build yet.', { tone: 'warn' });
    try {
      if (await connectMail(p)) {
        await loadMailAccounts().catch(() => {});
        setLeft(SECONDS);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t connect', { tone: 'warn' });
    }
  };

  const status =
    e.status === 'sent'
      ? `Sent from ${from ? providerName(from) : 'your email'}`
      : e.status === 'canceled'
        ? 'Not sent'
        : e.status === 'failed'
          ? (e.error ?? 'Couldn’t send')
          : from
            ? `Sending in ${Math.max(left, 0)}…`
            : 'Connect your email to send it';

  return (
    <Card dim={e.status === 'canceled'}>
      <View style={styles.head}>
        <Mail size={15} color={colors.textSecondary} strokeWidth={1.8} />
        <T variant="caption" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
          To {e.to}
        </T>
      </View>
      <T variant="subhead" weight="600" numberOfLines={1}>
        {e.subject || '(no subject)'}
      </T>
      <T variant="footnote" tone="secondary" numberOfLines={3}>
        {e.body}
      </T>
      <View style={styles.foot}>
        <View style={styles.status}>
          {e.status === 'sent' ? <Check size={14} color={colors.text} strokeWidth={2.2} /> : null}
          <T variant="caption" tone={e.status === 'failed' ? 'secondary' : 'tertiary'} numberOfLines={2} style={{ flexShrink: 1 }}>
            {status}
          </T>
        </View>
        {e.status === 'waiting' && from ? (
          <PressableScale haptic="tick" onPress={() => set({ status: 'canceled' })} hitSlop={8} style={[styles.pill, { backgroundColor: colors.surface2 }]} accessibilityLabel="Cancel sending">
            <T variant="footnote" weight="600">
              Cancel
            </T>
          </PressableScale>
        ) : e.status === 'waiting' && !hasMail() ? (
          <PressableScale haptic="tick" onPress={() => void connect()} style={[styles.pill, { backgroundColor: colors.surface2 }]} accessibilityLabel="Connect your email">
            <T variant="footnote" weight="600">
              Connect
            </T>
          </PressableScale>
        ) : e.status === 'canceled' || e.status === 'failed' ? (
          <PressableScale
            haptic="tick"
            onPress={() => router.push({ pathname: '/compose', params: { to: e.to, subject: e.subject, body: e.body } })}
            style={[styles.pill, { backgroundColor: colors.surface2 }]}
            accessibilityLabel="Edit and send"
          >
            <T variant="footnote" weight="600">
              Edit
            </T>
          </PressableScale>
        ) : null}
      </View>
    </Card>
  );
}

/** Events Tentey moved or cancelled for you. */
export function ChangedCard({ items }: { items: ChangedEvent[] }) {
  const { colors } = useTheme();
  return (
    <Card>
      {items.map((c, i) => (
        <View key={`${c.title}-${i}`} style={styles.head}>
          <CalendarDays size={15} color={colors.textSecondary} strokeWidth={1.8} />
          <T variant="footnote" numberOfLines={2} style={{ flex: 1, textDecorationLine: c.action === 'cancel' && c.done ? 'line-through' : 'none' }}>
            <T variant="footnote" weight="600">
              {c.title}
            </T>
            {c.done ? (c.action === 'cancel' ? '  cancelled' : `  moved to ${c.start ? when(c.start) : 'the new time'}`) : '  couldn’t be changed (that calendar doesn’t allow it)'}
          </T>
        </View>
      ))}
    </Card>
  );
}

/** Notes Tentey made for you: tap to open. */
export function MadeNotes({ items }: { items: { id: string; title: string }[] }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      {items.map((n) => (
        <Animated.View key={n.id} entering={FadeIn.duration(220)}>
          <PressableScale haptic="tick" onPress={() => router.push({ pathname: '/note/[id]', params: { id: n.id } })} style={[styles.card, styles.row, { borderColor: colors.border }]}>
            <FileText size={16} color={colors.textSecondary} strokeWidth={1.8} />
            <View style={{ flex: 1 }}>
              <T variant="subhead" weight="600" numberOfLines={1}>
                {n.title}
              </T>
              <T variant="caption" tone="tertiary">
                Saved in your notes
              </T>
            </View>
          </PressableScale>
        </Animated.View>
      ))}
    </View>
  );
}

/** A skill Tentey drafted: add it to one of your teams (you see it and can change it first). */
export function SkillCard({ s }: { s: SkillDraftOut }) {
  const { colors } = useTheme();
  const all = useTeams((st) => st.teams);
  const teams = useMemo(() => all.filter((t) => t.kind !== 'dm'), [all]);
  const open = (teamId: string) =>
    router.push({ pathname: '/team/skill', params: { id: teamId, draft: JSON.stringify(s) } });
  const add = () => {
    if (!teams.length) return toast('Make a team first, then add skills to it.');
    if (teams.length === 1) return open(teams[0].id);
    menu(
      teams.map((t) => ({ label: t.name, onPress: () => open(t.id) })),
      'Add it to which team?',
    );
  };
  return (
    <Card>
      <View style={styles.row}>
        <AgentMark slug={slugFor(s.name)} icon={s.icon} size={32} />
        <View style={{ flex: 1 }}>
          <T variant="subhead" weight="600" numberOfLines={1}>
            {s.name}
            <T variant="footnote" tone="tertiary">
              {'  '}@{slugFor(s.name)}
            </T>
          </T>
          <T variant="caption" tone="secondary" numberOfLines={2}>
            {s.description}
          </T>
        </View>
      </View>
      <PressableScale haptic="tick" onPress={add} style={[styles.pill, styles.wide, { backgroundColor: colors.surface2 }]} accessibilityLabel={`Add ${s.name} to a team`}>
        <T variant="footnote" weight="600">
          Add to a team
        </T>
      </PressableScale>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 6, width: '100%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 4 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 },
  pill: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7 },
  wide: { alignItems: 'center', marginTop: 4 },
});
