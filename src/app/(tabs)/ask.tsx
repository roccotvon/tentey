import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { TentTile } from '@/components/brand/TentMark';
import { Monogram } from '@/components/teams/Monogram';
import { Button, IconButton, PageHeader, PressableScale, T, TabScreen } from '@/components/ui';
import { PenLine } from '@/components/ui/icons';
import { plain } from '@/domain/blocks';
import { skillName } from '@/features/skills/skills';
import { supabase, useAuth } from '@/services/auth';
import { dmPartners, loadTeams, seen, teamActivity, unread, useTeams, type TeamActivity } from '@/services/social';
import { attachmentLine } from '@/services/chatFiles';
import { useChat } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { useTheme } from '@/theme/ThemeProvider';

/** "2:14 PM" today, "Tue" this week, "Dec 3" before that. */
function when(at: string | number): string {
  const d = new Date(at);
  const days = (Date.now() - d.getTime()) / 86_400_000;
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days < 6) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** One chat in the list: who, the last thing said, when, and a dot when there's something new. */
function ChatRow({ avatar, name, line, at, fresh, onPress, index }: { avatar: React.ReactNode; name: string; line: string; at?: string | number; fresh?: boolean; onPress: () => void; index: number }) {
  const { colors } = useTheme();
  return (
    <Animated.View entering={index < 14 ? FadeIn.duration(200).delay(index * 25) : undefined}>
      <PressableScale scaleTo={0.985} onPress={onPress} style={styles.row} accessibilityLabel={`${name}${fresh ? ', new messages' : ''}. ${line}`}>
        {avatar}
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.rowTop}>
            <T variant="body" weight={fresh ? '700' : '600'} numberOfLines={1} style={{ flex: 1 }}>
              {name}
            </T>
            {at ? (
              <T variant="caption" tone={fresh ? 'primary' : 'tertiary'} weight={fresh ? '600' : '400'}>
                {when(at)}
              </T>
            ) : null}
          </View>
          <View style={styles.rowTop}>
            <T variant="footnote" tone={fresh ? 'primary' : 'secondary'} weight={fresh ? '500' : '400'} numberOfLines={1} style={{ flex: 1 }}>
              {line}
            </T>
            {fresh ? <View style={[styles.dot, { backgroundColor: colors.text }]} /> : null}
          </View>
        </View>
      </PressableScale>
    </Animated.View>
  );
}

/**
 * Chats: Tentey at the top, then everyone you message, newest first. Tap one to open it; Tentey
 * is in every chat too (type @tentey).
 */
export default function Chats() {
  const { user } = useAuth();
  const username = useSettings((s) => s.username);
  const teams = useTeams((s) => s.teams);
  const partners = dmPartners((s) => s.byTeam);
  const lastSeen = seen((s) => s.at);
  const lastAsk = useChat((s) => [...s.messages].reverse().find((m) => !m.pending && m.text.trim()));
  const [activity, setActivity] = useState<Record<string, TeamActivity>>({});
  const [refreshing, setRefreshing] = useState(false);
  const dms = teams.filter((t) => t.kind === 'dm');
  const ids = dms.map((t) => t.id).join(',');

  const refresh = useCallback(async () => {
    if (!user) return;
    const list = await loadTeams().catch(() => []);
    const dmIds = list.filter((t) => t.kind === 'dm').map((t) => t.id);
    if (dmIds.length) setActivity(await teamActivity(dmIds).catch(() => ({})));
  }, [user]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  useEffect(() => {
    if (ids) void teamActivity(ids.split(',')).then(setActivity).catch(() => {});
  }, [ids]);
  // Live: any new message in a chat you can see (the database only sends you your own chats).
  // A new DM from someone shows up the moment they send their first message.
  useEffect(() => {
    if (!user) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = supabase
      .channel(`chats:${user.id}:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_messages' }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => void refresh(), 400);
      })
      .subscribe();
    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(sub);
    };
  }, [user, refresh]);

  const requests = dms.filter((t) => t.pending);
  const sorted = dms.filter((t) => !t.pending).sort((a, b) => (activity[b.id]?.last?.at ?? b.created_at).localeCompare(activity[a.id]?.last?.at ?? a.created_at));
  const preview = (a: TeamActivity | undefined, teamId: string) => {
    const l = a?.last;
    if (!l) return 'Say hi';
    const text = l.noteTitle ? `Shared “${l.noteTitle}”` : plain(l.body).replace(/\s+/g, ' ') || attachmentLine(l.files);
    if (l.agent) return `${skillName(l.agent, teamId)}: ${text}`;
    return l.author === user?.id ? `You: ${text}` : text;
  };
  const canMessage = Boolean(user && username);

  return (
    <TabScreen gap={14} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => (setRefreshing(true), void refresh().finally(() => setRefreshing(false)))} />}>
      <PageHeader
        title="Chats"
        right={canMessage ? <IconButton icon={PenLine} label="New message" onPress={() => router.push('/dm/new')} /> : null}
      />
      <View>
        <ChatRow
          index={0}
          avatar={<TentTile size={48} />}
          name="Tentey"
          line={lastAsk ? (lastAsk.role === 'user' ? `You: ${lastAsk.text}` : plain(lastAsk.text).replace(/\s+/g, ' ')) : 'Ask about your day, send an email, plan your week'}
          at={lastAsk?.at}
          onPress={() => router.push('/tentey')}
        />
        {(user ? requests : []).map((t, i) => {
          const p = partners[t.id];
          const name = p?.name || (p ? `@${p.username}` : 'Someone');
          return (
            <ChatRow
              key={t.id}
              index={i + 1}
              avatar={<Monogram text={p?.name || p?.username || '?'} size={48} />}
              name={name}
              line={`Message request · ${preview(activity[t.id], t.id)}`}
              at={activity[t.id]?.last?.at}
              fresh
              onPress={() => router.push({ pathname: '/dm/[id]', params: { id: t.id, name } })}
            />
          );
        })}
        {(user ? sorted : []).map((t, i) => {
          const p = partners[t.id];
          const name = p?.name || (p ? `@${p.username}` : 'Someone');
          return (
            <ChatRow
              key={t.id}
              index={i + 1 + requests.length}
              avatar={<Monogram text={p?.name || p?.username || '?'} size={48} />}
              name={name}
              line={preview(activity[t.id], t.id)}
              at={activity[t.id]?.last?.at}
              fresh={unread(activity[t.id], lastSeen[t.id], user?.id)}
              onPress={() => router.push({ pathname: '/dm/[id]', params: { id: t.id, name } })}
            />
          );
        })}
      </View>
      {!dms.length || !user ? (
        <Animated.View entering={FadeIn.duration(220).delay(80)} style={styles.invite}>
          <T variant="callout" tone="secondary" align="center">
            {canMessage ? 'Message anyone on Tentey by their @username. Tentey joins in when you mention it.' : user ? 'Choose your @username to message people.' : 'Sign in to message people on Tentey.'}
          </T>
          <Button
            label={canMessage ? 'New message' : user ? 'Choose your @username' : 'Sign in'}
            variant="secondary"
            size="md"
            onPress={() => router.push(canMessage ? '/dm/new' : user ? '/username' : '/settings')}
          />
        </Animated.View>
      ) : null}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  invite: { alignItems: 'center', gap: 12, paddingTop: 18, paddingHorizontal: 12 },
});
