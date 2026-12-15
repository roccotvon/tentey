import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { KindIcon } from '@/components/notes/KindIcon';
import { PressableScale, SkeletonRow, T } from '@/components/ui';
import { blocks, GENERAL, hidden, isMeeting, loadSharedNotes, people, type Channel, type TeamMessage } from '@/services/social';
import { useAuth } from '@/services/auth';
import { useUI } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { rise } from './motion';

const day = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const length = (start: number, end?: number) => {
  if (!end || end <= start) return null;
  const min = Math.round((end - start) / 60_000);
  return min < 60 ? `${Math.max(1, min)} min` : `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim();
};

/**
 * Every note shared into a team, from any channel, newest first. `meetings` keeps only meeting and
 * call recordings. Tapping one opens it read-only.
 */
export function SharedNotesList({ teamId, channels, mode }: { teamId: string; channels: Channel[]; mode: 'notes' | 'meetings' }) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const [items, setItems] = useState<TeamMessage[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const blocked = blocks((b) => b.ids);
  const reported = hidden((h) => h.ids);

  const load = useCallback(() => loadSharedNotes(teamId).then(setItems).catch(() => setItems((cur) => cur ?? [])), [teamId]);
  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  const names = useMemo(() => Object.fromEntries(channels.map((c) => [c.id, c.name])), [channels]);
  const shown = useMemo(
    () => (items ?? []).filter((m) => m.note && (mode === 'notes' || isMeeting(m.note)) && !reported.has(m.id) && !(m.author && blocked.has(m.author))),
    [items, mode, reported, blocked],
  );

  if (!items) {
    return (
      <View style={styles.list} accessibilityLabel="Loading shared notes">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </View>
    );
  }

  return (
    <FlatList
      data={shown}
      keyExtractor={(m) => m.id}
      contentContainerStyle={[styles.list, { flexGrow: 1 }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => (setRefreshing(true), void load().finally(() => setRefreshing(false)))} />}
      renderItem={({ item, index }) => (
        <Animated.View entering={index < 12 ? rise : undefined}>
          <Row m={item} channel={item.channel_id ? (names[item.channel_id] ?? 'channel') : GENERAL} me={user?.id} />
        </Animated.View>
      )}
      ItemSeparatorComponent={() => <View style={[styles.sep, { backgroundColor: colors.border }]} />}
      ListEmptyComponent={
        <View style={styles.empty}>
          <T variant="serifSmall">{mode === 'meetings' ? 'No meetings shared yet' : 'No notes shared yet'}</T>
          <T variant="footnote" tone="secondary" align="center" style={{ maxWidth: 280 }}>
            {mode === 'meetings'
              ? 'Record a meeting or a call, then share it into any channel with the + button in Chat. Every recording shared here shows up in this list.'
              : 'Share a note into any channel with the + button in Chat. Everything the team shares collects here.'}
          </T>
        </View>
      }
    />
  );
}

function Row({ m, channel, me }: { m: TeamMessage; channel: string; me?: string }) {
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
          {[day(note.startedAt), took, `#${channel}`, who].filter(Boolean).join('  ·  ')}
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
  badge: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
});
