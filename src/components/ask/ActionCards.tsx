import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { AgentMark } from '@/components/teams/AgentMark';
import { PressableScale, T } from '@/components/ui';
import { CalendarDays, Check, FileText, Mail } from '@/components/ui/icons';
import type { AskEmail, ChangedEvent, SkillDraftOut } from '@/domain/types';
import { slugFor } from '@/features/skills/skills';
import { menu } from '@/lib/dialog';
import { applyChange, dismissChange, isSending, sendProposedEmail } from '@/features/ask/ask';
import { connectMail, loadMailAccounts, mailReady, providerName, useMail, type MailProvider } from '@/services/mail';
import { useTeams } from '@/services/social';
import { useChat } from '@/state/notes';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

const when = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

function Card({ children, dim }: { children: React.ReactNode; dim?: boolean }) {
  const { colors } = useTheme();
  return <Animated.View entering={FadeIn.duration(220)} style={[styles.card, { borderColor: colors.border, opacity: dim ? 0.6 : 1 }]}>{children}</Animated.View>;
}

function Pill({ label, onPress, strong, busy }: { label: string; onPress: () => void; strong?: boolean; busy?: boolean }) {
  const { colors } = useTheme();
  return (
    <PressableScale
      haptic="tick"
      disabled={busy}
      onPress={onPress}
      hitSlop={6}
      style={[styles.pill, { backgroundColor: strong ? colors.surface2 : 'transparent', borderColor: colors.border, borderWidth: strong ? 0 : StyleSheet.hairlineWidth, opacity: busy ? 0.6 : 1 }]}
      accessibilityLabel={label}
    >
      <T variant="footnote" weight="600">
        {label}
      </T>
    </PressableScale>
  );
}

/**
 * An email Tentey wrote for you: who it's to, the subject and the first lines. Nothing goes out
 * until you tap Send (from your connected account); Edit opens it in Compose.
 */
export function EmailCard({ messageId, e }: { messageId: string; e: AskEmail }) {
  const { colors } = useTheme();
  const accounts = useMail((s) => s.accounts);
  const from = (Object.keys(accounts) as MailProvider[])[0];
  // 'sending' saved from a run that was closed mid-send: it may or may not have gone.
  const stuck = e.status === 'sending' && !isSending(messageId);
  const open = e.status === 'proposed' || e.status === 'waiting' || e.status === 'failed' || stuck;
  const set = (patch: Partial<AskEmail>) => {
    const m = useChat.getState().messages.find((x) => x.id === messageId);
    if (m?.email) useChat.getState().update(messageId, { email: { ...m.email, ...patch } });
  };

  const connect = async () => {
    const p: MailProvider | null = mailReady('google') ? 'google' : mailReady('microsoft') ? 'microsoft' : null;
    if (!p) return toast('Email isn’t set up in this build yet.', { tone: 'warn' });
    try {
      if (await connectMail(p)) await loadMailAccounts().catch(() => {});
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t connect', { tone: 'warn' });
    }
  };
  const edit = () => router.push({ pathname: '/compose', params: { to: e.to, subject: e.subject, body: e.body } });

  const status =
    e.status === 'sent'
      ? `Sent from ${from ? providerName(from) : 'your email'}`
      : e.status === 'canceled'
        ? 'Not sent'
        : e.status === 'sending' && !stuck
          ? 'Sending…'
          : stuck
            ? 'It may not have sent. Check your Sent folder before sending again.'
            : e.status === 'failed'
              ? (e.error ?? 'Couldn’t send')
              : from
                ? `Sends from ${providerName(from)}`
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
      <T variant="footnote" tone="secondary" numberOfLines={4}>
        {e.body}
      </T>
      <View style={styles.status}>
        {e.status === 'sent' ? <Check size={14} color={colors.text} strokeWidth={2.2} /> : null}
        <T variant="caption" tone="tertiary" numberOfLines={2} style={{ flexShrink: 1 }}>
          {status}
        </T>
      </View>
      {open ? (
        <View style={styles.actions}>
          {from ? <Pill strong label={e.status === 'failed' || stuck ? 'Send again' : 'Send'} onPress={() => void sendProposedEmail(messageId, from)} /> : <Pill strong label="Connect email" onPress={() => void connect()} />}
          <Pill label="Edit" onPress={edit} />
          <Pill label="Don’t send" onPress={() => set({ status: 'canceled' })} />
        </View>
      ) : e.status === 'canceled' ? (
        <View style={styles.actions}>
          <Pill label="Edit and send" onPress={edit} />
        </View>
      ) : null}
    </Card>
  );
}

/** Moves and cancels Tentey set up: each happens when you tap it. */
export function ChangedCard({ messageId, items }: { messageId: string; items: ChangedEvent[] }) {
  const { colors } = useTheme();
  return (
    <Card>
      {items.map((c, i) => {
        // Older builds made the change straight away and saved `done`.
        const status = c.status ?? (c.done ? 'done' : 'failed');
        const what = c.action === 'cancel' ? 'Cancel' : `Move to ${c.start ? when(c.start) : 'the new time'}`;
        const line =
          status === 'done'
            ? c.action === 'cancel'
              ? 'Cancelled'
              : `Moved to ${c.start ? when(c.start) : 'the new time'}`
            : status === 'failed'
              ? (c.error ?? 'Couldn’t change it')
              : status === 'dismissed'
                ? 'Left as it is'
                : status === 'working'
                  ? 'Changing…'
                  : what;
        return (
          <View key={`${c.title}-${i}`} style={[styles.change, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <View style={styles.head}>
              <CalendarDays size={15} color={colors.textSecondary} strokeWidth={1.8} />
              <View style={{ flex: 1 }}>
                <T variant="footnote" weight="600" numberOfLines={1} style={{ textDecorationLine: status === 'done' && c.action === 'cancel' ? 'line-through' : 'none' }}>
                  {c.title}
                </T>
                <T variant="caption" tone={status === 'proposed' ? 'secondary' : 'tertiary'} numberOfLines={2}>
                  {line}
                </T>
              </View>
              {status === 'done' ? <Check size={15} color={colors.text} strokeWidth={2.2} /> : null}
            </View>
            {status === 'proposed' || status === 'working' ? (
              <View style={styles.actions}>
                <Pill strong busy={status === 'working'} label={c.action === 'cancel' ? 'Cancel it' : 'Move it'} onPress={() => void applyChange(messageId, i)} />
                <Pill label="Keep it" onPress={() => dismissChange(messageId, i)} />
              </View>
            ) : null}
          </View>
        );
      })}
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
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  change: { gap: 6, paddingVertical: 4 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 },
  pill: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 7 },
  wide: { alignItems: 'center', marginTop: 4 },
});
