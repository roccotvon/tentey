import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Button, IconButton, PageHeader, PressableScale, SectionLabel, SkeletonRow, T, TabScreen } from '@/components/ui';
import { ChevronRight, FileText, MessageCircle, Plus } from '@/components/ui/icons';
import { TeamAvatar } from '@/components/teams/TeamAvatar';
import { rise } from '@/components/teams/motion';
import { useAuth } from '@/services/auth';
import { loadTeams, myProfile, seen, teamActivity, unread, useTeams, type TeamActivity } from '@/services/social';
import { attachmentLine } from '@/services/chatFiles';
import { useSettings } from '@/state/settings';
import { useTheme } from '@/theme/ThemeProvider';


/** "2:14 PM" today, "Tue" this week, "Dec 3" before that. */
function when(iso: string): string {
  const d = new Date(iso);
  const days = (Date.now() - d.getTime()) / 86_400_000;
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days < 6) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** Teams: groups of people who share notes with each other and talk about them. */
export default function Teams() {
  const { colors } = useTheme();
  const { user } = useAuth();
  const username = useSettings((s) => s.username);
  const all = useTeams((s) => s.teams);
  // DMs live in Chats; this is just teams.
  const teams = useMemo(() => all.filter((t) => t.kind !== 'dm'), [all]);
  const lastSeen = seen((s) => s.at);
  const loaded = useTeams((s) => s.loaded);
  const [refreshing, setRefreshing] = useState(false);
  const [activity, setActivity] = useState<Record<string, TeamActivity>>({});
  const ids = teams.map((t) => t.id).join(',');

  useEffect(() => {
    if (ids) void teamActivity(ids.split(',')).then(setActivity).catch(() => {});
  }, [ids]);

  // Most recently active first, so the team that's talking is on top.
  // Invites you haven't answered sit on top.
  const sorted = [...teams].sort((a, b) => Number(Boolean(b.pending)) - Number(Boolean(a.pending)) || (activity[b.id]?.last?.at ?? b.created_at).localeCompare(activity[a.id]?.last?.at ?? a.created_at));

  const refresh = useCallback(async () => {
    if (!user) return;
    const [list] = await Promise.all([loadTeams(), myProfile()]).catch(() => [[] as { id: string }[]]);
    const ids = (list as { id: string; kind?: string }[]).filter((t) => t.kind !== 'dm').map((t) => t.id);
    if (ids.length) setActivity(await teamActivity(ids).catch(() => ({})));
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  return (
    <TabScreen gap={24} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => (setRefreshing(true), void refresh().finally(() => setRefreshing(false)))} />}>
      <PageHeader
        title="Teams"
        sub={username ? `You’re @${username}` : undefined}
        right={user && username ? <IconButton icon={Plus} label="New team" variant="accent" onPress={() => router.push('/team/new')} /> : null}
      />

      {!user || !username ? (
        <View style={[styles.intro, { backgroundColor: colors.surface }]}>
          <T variant="serif">Notes are better shared</T>
          <T variant="callout" tone="secondary">
            Make a team for your deal team, your class or your group chat. Add people by @username, drop notes in, and talk them through.
          </T>
          <Button label={user ? 'Choose your @username' : 'Sign in to use Teams'} onPress={() => router.push(user ? '/username' : '/settings')} style={{ marginTop: 6 }} />
        </View>
      ) : !loaded && !teams.length ? (
        <View style={{ gap: 10 }} accessibilityLabel="Loading your teams">
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </View>
      ) : teams.length ? (
        <View style={{ gap: 10 }}>
          <SectionLabel>Your teams</SectionLabel>
          <View style={{ gap: 10 }}>
            {sorted.map((t, i) => {
              const a = activity[t.id];
              const last = a?.last ? (a.last.noteTitle ? `Shared “${a.last.noteTitle}”` : a.last.body || attachmentLine(a.last.files)) : 'No messages yet. Share a note to start.';
              return (
                <Animated.View key={t.id} entering={i < 12 ? rise : undefined}>
                  <PressableScale
                    scaleTo={0.985}
                    onPress={() => router.push({ pathname: '/team/[id]', params: { id: t.id, name: t.name } })}
                    style={[styles.card, { backgroundColor: colors.surface }]}
                  >
                    <View style={styles.cardTop}>
                      <TeamAvatar name={t.name} photo={t.photo} size={44} />
                      <View style={{ flex: 1 }}>
                        <T variant="headline" numberOfLines={1} style={unread(a, lastSeen[t.id], user?.id) ? { fontWeight: '700' } : undefined}>
                          {t.name}
                        </T>
                        <T variant="caption" tone="tertiary">
                          {[t.pending ? 'Invite · tap to accept or delete' : null, a ? `${a.members} ${a.members === 1 ? 'person' : 'people'}` : null, a ? `${a.notes} ${a.notes === 1 ? 'note' : 'notes'} shared` : null, t.role === 'owner' ? 'You run it' : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </T>
                      </View>
                      {a?.last ? (
                        <View style={styles.when}>
                          <T variant="caption" tone="tertiary">
                            {when(a.last.at)}
                          </T>
                          {unread(a, lastSeen[t.id], user?.id) ? <View style={[styles.dot, { backgroundColor: colors.text }]} /> : null}
                        </View>
                      ) : (
                        <ChevronRight size={16} color={colors.textTertiary} />
                      )}
                    </View>
                    <View style={[styles.last, { borderTopColor: colors.border }]}>
                      {a?.last?.noteTitle ? <FileText size={13} color={colors.textSecondary} /> : <MessageCircle size={13} color={colors.textSecondary} />}
                      <T variant="footnote" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
                        {last}
                      </T>
                    </View>
                  </PressableScale>
                </Animated.View>
              );
            })}
          </View>
          <PressableScale onPress={() => router.push('/team/new')} style={[styles.newRow, { borderColor: colors.border }]}>
            <Plus size={16} color={colors.text} />
            <T variant="subhead" weight="500">
              New team
            </T>
          </PressableScale>
        </View>
      ) : (
        <View style={[styles.intro, { backgroundColor: colors.surface }]}>
          <T variant="serif">Start your first team</T>
          <T variant="callout" tone="secondary">
            Add people by @username. Anything you share lands in the team’s thread, where everyone can read it and reply.
          </T>
          <Button label="New team" onPress={() => router.push('/team/new')} style={{ marginTop: 6 }} />
        </View>
      )}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  intro: { padding: 20, borderRadius: 22, gap: 8 },
  card: { borderRadius: 20, padding: 14, gap: 12 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  last: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  when: { alignItems: 'flex-end', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  newRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', paddingVertical: 14 },
});
