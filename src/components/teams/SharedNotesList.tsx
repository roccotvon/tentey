import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, SectionList, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { KindIcon } from '@/components/notes/KindIcon';
import { PressableScale, SkeletonRow, T } from '@/components/ui';
import { blocks, GENERAL, hidden, isMeeting, people, useSharedNotes, type Channel, type TeamMessage } from '@/services/social';
import { useAuth } from '@/services/auth';
import { useUI } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { rise } from './motion';

const day = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayKey = (ms: number) => new Date(ms).toDateString();
const dayTitle = (ms: number) => {
  const d = new Date(ms).toDateString();
  if (d === new Date().toDateString()) return 'Today';
  if (d === new Date(Date.now() - 864e5).toDateString()) return 'Yesterday';
  return new Date(ms).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
};
const length = (start: number, end?: number) => {
  if (!end || end <= start) return null;
  const min = Math.round((end - start) / 60_000);
  return min < 60 ? `${Math.max(1, min)} min` : `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim();
};

/**
 * Every note shared into a team, from any channel, newest first. `calendar` keeps the meeting and
 * call recordings and lays them out by day. The list is cached, so switching views never reloads.
 * Tapping one opens it read-only.
 */
export function SharedNotesList({ teamId, channels, mode }: { teamId: string; channels: Channel[]; mode: 'notes' | 'calendar' }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const { items, refresh } = useSharedNotes(teamId);
  const [refreshing, setRefreshing] = useState(false);
  // Rows fade in only the first time this team's list arrives, not on every switch back.
  const animate = useRef(items === null).current;
  const blocked = blocks((b) => b.ids);
  const reported = hidden((h) => h.ids);

  const names = useMemo(() => Object.fromEntries(channels.map((c) => [c.id, c.name])), [channels]);
  const shown = useMemo(
    () => (items ?? []).filter((m) => m.note && (mode === 'notes' || isMeeting(m.note)) && !reported.has(m.id) && !(m.author && blocked.has(m.author))),
    [items, mode, reported, blocked],
  );
  const days = useMemo(() => {
    if (mode !== 'calendar') return [];
    const out: { key: string; title: string; data: TeamMessage[] }[] = [];
    for (const m of [...shown].sort((x, y) => y.note!.startedAt - x.note!.startedAt)) {
      const k = dayKey(m.note!.startedAt);
      const last = out[out.length - 1];
      if (last?.key === k) last.data.push(m);
      else out.push({ key: k, title: dayTitle(m.note!.startedAt), data: [m] });
    }
    return out;
  }, [shown, mode]);

  if (!items) {
    return (
      <View style={styles.list} accessibilityLabel="Loading shared notes">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </View>
    );
  }

  const pull = <RefreshControl refreshing={refreshing} onRefresh={() => (setRefreshing(true), void refresh().finally(() => setRefreshing(false)))} />;
  const channelOf = (m: TeamMessage) => (m.channel_id ? (names[m.channel_id] ?? 'channel') : GENERAL);
  const empty = (
    <View style={styles.empty}>
      <T variant="footnote" tone="secondary">
        {mode === 'calendar' ? 'No meetings shared yet' : 'No notes shared yet'}
      </T>
    </View>
  );
  const sep = () => <View style={[styles.sep, { backgroundColor: colors.border }]} />;

  if (mode === 'calendar') {
    return (
      <SectionList
        sections={days}
        keyExtractor={(m) => m.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={[styles.list, { flexGrow: 1 }]}
        refreshControl={pull}
        renderSectionHeader={({ section }) => (
          <T variant="footnote" weight="600" tone="tertiary" style={styles.day}>
            {section.title}
          </T>
        )}
        renderItem={({ item, index }) => (
          <Animated.View entering={animate && index < 12 ? rise : undefined}>
            <Row m={item} channel={channelOf(item)} me={user?.id} time />
          </Animated.View>
        )}
        ItemSeparatorComponent={sep}
        ListEmptyComponent={empty}
      />
    );
  }

  return (
    <FlatList
      data={shown}
      keyExtractor={(m) => m.id}
      contentContainerStyle={[styles.list, { flexGrow: 1 }]}
      refreshControl={pull}
      renderItem={({ item, index }) => (
        <Animated.View entering={animate && index < 12 ? rise : undefined}>
          <Row m={item} channel={channelOf(item)} me={user?.id} />
        </Animated.View>
      )}
      ItemSeparatorComponent={sep}
      ListEmptyComponent={empty}
    />
  );
}

function Row({ m, channel, me, time }: { m: TeamMessage; channel: string; me?: string; time?: boolean }) {
  const { colors } = useTheme();
  const view = useUI((s) => s.view);
  const author = people((s) => (m.author ? s.byId[m.author] : undefined));
  const note = m.note!;
  const who = m.agent ? 'Tentey' : m.author === me ? 'You' : author?.name || (author ? `@${author.username}` : 'Someone');
  const took = length(note.startedAt, note.endedAt);
  return (
    <PressableScale
      scaleTo={0.985}
      onPress={() => {
        view({ note, from: note.merged ? (note.mergedFrom?.join(' and ') ?? who) : who });
        router.push('/shared-note');
      }}
      accessibilityLabel={`${note.title || 'Untitled'}, shared by ${who} in ${channel}`}
      style={styles.row}
    >
      <KindIcon note={{ kind: note.kind, source: 'heard' }} size={36} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="headline" numberOfLines={1}>
          {note.title || 'Untitled'}
        </T>
        <T variant="caption" tone="tertiary" numberOfLines={1}>
          {[time ? clock(note.startedAt) : day(note.startedAt), took, `#${channel}`, who].filter(Boolean).join('  ·  ')}
        </T>
        {note.summary ? (
          <T variant="footnote" tone="secondary" numberOfLines={2} style={{ marginTop: 2 }}>
            {note.summary.replace(/\*\*/g, '')}
          </T>
        ) : null}
      </View>
      {note.merged ? (
        <View style={[styles.badge, { backgroundColor: colors.surface }]}>
          <T variant="caption" tone="secondary">
            Combined
          </T>
        </View>
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: space.gutter, paddingVertical: 12, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 48 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 40 },
  day: { paddingTop: 14, paddingBottom: 2 },
  badge: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
});
