import { router, useLocalSearchParams } from 'expo-router';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChannelBar } from '@/components/teams/ChannelBar';
import { Conversation } from '@/components/teams/Conversation';
import { shareInvite } from '@/components/teams/invite';
import { SharedNotesList } from '@/components/teams/SharedNotesList';
import { Button, IconButton, PressableScale, Segmented, T } from '@/components/ui';
import { ChevronDown, ChevronLeft, Pin, Settings2 } from '@/components/ui/icons';
import { confirm, menu, prompt } from '@/lib/dialog';
import { useAuth } from '@/services/auth';
import {
  canManageChannel,
  createChannel,
  deleteChannel,
  GENERAL,
  loadTeams,
  renameChannel,
  useChannels,
  useTeams,
  useThread,
  type Channel,
} from '@/services/social';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

type TeamView = 'chat' | 'notes' | 'calendar';
const VIEWS: { value: TeamView; label: string }[] = [
  { value: 'chat', label: 'Chat' },
  { value: 'notes', label: 'Notes' },
  { value: 'calendar', label: 'Calendar' },
];

/** The channel you last had open in each team, so coming back (or switching teams) lands there. */
const lastChannel = new Map<string, string | null>();

const fail = (e: unknown, fallback: string) => toast(e instanceof Error ? e.message : fallback, { tone: 'warn' });

/**
 * A team: its channels' chat (General plus the ones members make), every note shared into it, and
 * its meeting recordings. Tap the team's name to jump to another team.
 */
export default function TeamScreen() {
  const { id, name, channel: channelParam } = useLocalSearchParams<{ id: string; name?: string; channel?: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const teams = useTeams((s) => s.teams);
  const teamsLoaded = useTeams((s) => s.loaded);
  const team = teams.find((t) => t.id === id);
  const [view, setView] = useState<TeamView>('chat');
  const [channelId, setChannelId] = useState<string | null>(() => channelParam ?? lastChannel.get(id) ?? null);
  const { channels, loaded: channelsLoaded, local } = useChannels(id);
  const { messages, loading, pin, reactions, react } = useThread(id, { channel: channelId });

  useEffect(() => {
    if (!teamsLoaded) void loadTeams().catch(() => {});
  }, [teamsLoaded]);
  useEffect(() => {
    lastChannel.set(id, channelId);
  }, [id, channelId]);
  // The open channel was deleted (here or by someone else): back to General.
  useEffect(() => {
    if (channelsLoaded && channelId && !channels.some((c) => c.id === channelId)) setChannelId(null);
  }, [channelsLoaded, channels, channelId]);

  const chatOpacity = useSharedValue(1);
  useEffect(() => {
    if (view === 'chat') {
      chatOpacity.value = 0;
      chatOpacity.value = withTiming(1, { duration: 180 });
    }
  }, [view, chatOpacity]);
  const chatFade = useAnimatedStyle(() => ({ opacity: chatOpacity.value }));

  const current = channels.find((c) => c.id === channelId);
  const channelName = current?.name ?? (channelId ? 'channel' : GENERAL);
  const title = team?.name ?? name ?? 'Team';

  const { main, replyCounts, pinned } = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of messages) if (m.reply_to) counts[m.reply_to] = (counts[m.reply_to] ?? 0) + 1;
    const top = messages.filter((m) => !m.reply_to);
    return { main: top, replyCounts: counts, pinned: top.filter((m) => m.pinned_at).sort((a, b) => Date.parse(b.pinned_at!) - Date.parse(a.pinned_at!)) };
  }, [messages]);

  const settings = () => router.push({ pathname: '/team/settings', params: { id } });

  const switchTeam = () => {
    const others = teams.filter((t) => t.id !== id);
    menu(
      [
        ...others.map((t) => ({ label: t.name, onPress: () => router.replace({ pathname: '/team/[id]', params: { id: t.id, name: t.name } }) })),
        { label: 'All teams', onPress: () => router.dismissTo('/teams') },
        { label: 'New team', onPress: () => router.push('/team/new') },
      ],
      others.length ? 'Switch team' : 'Your teams',
    );
  };

  const newChannel = async () => {
    const raw = await prompt('New channel', {
      message: 'Keep one topic in one place, like #design or #hiring. Everyone in the team can see it.',
      placeholder: 'design',
      confirm: 'Create',
    });
    if (!raw) return;
    try {
      const c = await createChannel(id, raw, channels);
      local.add(c);
      setChannelId(c.id);
      setView('chat');
    } catch (e) {
      fail(e, 'Couldn’t make the channel');
    }
  };

  const manageChannel = (c: Channel) => {
    if (!canManageChannel(c, team, user?.id)) return;
    menu(
      [
        {
          label: 'Rename',
          onPress: () =>
            void prompt(`Rename #${c.name}`, { initial: c.name, confirm: 'Rename' }).then(async (raw) => {
              if (!raw) return;
              try {
                local.rename(c.id, await renameChannel(c, raw, channels));
              } catch (e) {
                fail(e, 'Couldn’t rename the channel');
              }
            }),
        },
        {
          label: 'Delete channel',
          destructive: true,
          onPress: () =>
            void confirm(`Delete #${c.name}?`, 'Its messages and the notes shared in it are deleted for everyone in the team. This can’t be undone.', 'Delete', {
              destructive: true,
            }).then(async (yes) => {
              if (!yes) return;
              try {
                await deleteChannel(c.id);
                local.remove(c.id);
                if (channelId === c.id) setChannelId(null);
              } catch (e) {
                fail(e, 'Couldn’t delete the channel');
              }
            }),
        },
      ],
      `#${c.name}`,
    );
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[styles.top, { paddingTop: insets.top + 6, borderBottomColor: colors.border }]}>
        <View style={styles.bar}>
          <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
          <PressableScale onPress={switchTeam} haptic="tick" scaleTo={0.98} accessibilityLabel={`${title}. Switch team`} style={styles.title}>
            <View style={styles.titleRow}>
              <T variant="serifSmall" numberOfLines={1} style={{ flexShrink: 1 }}>
                {title}
              </T>
              <ChevronDown size={15} color={colors.textSecondary} strokeWidth={2} />
            </View>
          </PressableScale>
          <IconButton icon={Settings2} label="Team settings" onPress={settings} />
        </View>
        <View style={styles.segment}>
          <Segmented options={VIEWS} value={view} onChange={setView} accessibilityLabel="Team view" />
        </View>
        {view === 'chat' ? (
          <ChannelBar channels={channels} current={channelId} onSelect={setChannelId} onCreate={() => void newChannel()} onManage={manageChannel} />
        ) : null}
        {view === 'chat' && pinned.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pins}>
            {pinned.map((m) => (
              <PressableScale
                key={m.id}
                haptic="tick"
                onPress={() => router.push({ pathname: '/team/thread', params: { id, msg: m.id } })}
                style={[styles.pin, { backgroundColor: colors.surface }]}
                accessibilityLabel={`Pinned: ${m.note?.title || m.body}`}
              >
                <Pin size={13} color={colors.text} strokeWidth={2} />
                <T variant="footnote" weight="600" numberOfLines={1} style={{ maxWidth: 190 }}>
                  {m.note?.title || m.body.replace(/\*\*/g, '')}
                </T>
                {replyCounts[m.id] ? (
                  <T variant="caption" tone="tertiary">
                    {replyCounts[m.id]}
                  </T>
                ) : null}
              </PressableScale>
            ))}
          </ScrollView>
        ) : null}
      </View>
      {!id ? null : (
        <>
          {/* Chat stays mounted while Notes or Calendar is open, so coming back is instant; each view fades in. */}
          <Animated.View style={[{ flex: 1, display: view === 'chat' ? 'flex' : 'none' }, chatFade]}>
            <Conversation
              key={channelId ?? GENERAL}
              teamId={id}
              channelId={channelId}
              channelName={channelName}
              items={main}
              replyCounts={replyCounts}
              loading={loading}
              onPin={pin}
              reactions={reactions}
              onReact={react}
              empty={
                <View style={styles.empty}>
                  <T variant="footnote" tone="secondary">
                    No messages yet
                  </T>
                  {channelId ? null : <Button label="Invite people" size="sm" variant="secondary" style={{ marginTop: 8 }} onPress={() => void shareInvite(id, title)} />}
                </View>
              }
            />
          </Animated.View>
          {view !== 'chat' ? (
            <Animated.View key={view} entering={FadeIn.duration(180)} style={{ flex: 1, paddingBottom: insets.bottom }}>
              <SharedNotesList teamId={id} channels={channels} mode={view} />
            </Animated.View>
          ) : null}
        </>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  top: { paddingBottom: 6, gap: 10 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space.gutter },
  title: { flex: 1, alignItems: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  segment: { paddingHorizontal: space.gutter },
  pins: { gap: 8, paddingHorizontal: space.gutter },
  pin: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 7 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
});
