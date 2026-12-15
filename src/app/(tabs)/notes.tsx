import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RECORD_DOCK_SPACE, RecordDock } from '@/components/listen/RecordButton';
import { NoteCard } from '@/components/notes/NoteCard';
import { Rise } from '@/components/notes/Rise';
import { Chip, IconButton, PageHeader, SectionLabel, T, TabScreen } from '@/components/ui';
import { PenLine, Search, X } from '@/components/ui/icons';
import { noteHaystack } from '@/domain/blocks';
import type { Note } from '@/domain/types';
import { addDays, todayKey } from '@/lib/time';
import { noteDay, useNotes } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { useTheme } from '@/theme/ThemeProvider';
import { layout, radius, space, type as typeScale } from '@/theme/tokens';

function dayTitle(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d).toLocaleDateString([], { day: 'numeric', month: 'long' });
  const name = key === todayKey() ? 'Today' : key === addDays(todayKey(), -1) ? 'Yesterday' : new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'long' });
  return `${name} · ${date}`;
}

/** Every note, newest day first, filed in folders. Search reads titles, summaries and every line. */
export default function Notes() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const notes = useNotes((s) => s.notes);
  const create = useNotes((s) => s.create);
  const folders = useSettings((s) => s.folders);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);

  const used = useMemo(() => folders.filter((f) => notes.some((n) => n.folder === f)), [folders, notes]);

  const days = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const shown = notes
      .filter((n) => !folder || n.folder === folder)
      .filter((n) => !needle || noteHaystack(n).includes(needle))
      .sort((a, b) => b.startedAt - a.startedAt);
    const groups: { key: string; notes: Note[] }[] = [];
    for (const n of shown) {
      const key = noteDay(n);
      const last = groups[groups.length - 1];
      if (last?.key === key) last.notes.push(n);
      else groups.push({ key, notes: [n] });
    }
    return groups;
  }, [notes, query, folder]);

  const write = () => router.push(`/note/${create()}`);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <TabScreen
        gap={18}
        stagger={false}
        contentStyle={{ paddingHorizontal: 0, paddingTop: insets.top + 4, paddingBottom: insets.bottom + layout.tabBarHeight + 36 + RECORD_DOCK_SPACE }}
      >
        <View style={{ paddingHorizontal: space.gutter, gap: 12 }}>
          <PageHeader
            title="Notes"
            right={
              <>
                <IconButton icon={searching ? X : Search} label={searching ? 'Close search' : 'Search'} onPress={() => (setSearching(!searching), setQuery(''))} />
                <IconButton icon={PenLine} label="Write a note" onPress={write} />
              </>
            }
          />
          {searching ? (
            <Rise style={[styles.search, { backgroundColor: colors.surface }]}>
              <Search size={16} color={colors.textTertiary} />
              <TextInput
                autoFocus
                value={query}
                onChangeText={setQuery}
                placeholder="Search people, topics, numbers"
                placeholderTextColor={colors.textTertiary}
                returnKeyType="search"
                style={[typeScale.callout, { flex: 1, color: colors.text, paddingVertical: 0 }]}
              />
            </Rise>
          ) : null}
        </View>

        {used.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: space.gutter }}>
            <Chip label="All" size="sm" selected={!folder} onPress={() => setFolder(null)} />
            {used.map((f) => (
              <Chip key={f} label={f} size="sm" selected={folder === f} onPress={() => setFolder(folder === f ? null : f)} />
            ))}
          </ScrollView>
        ) : null}

        <View style={{ paddingHorizontal: space.gutter, gap: 20 }}>
          {days.map((d, di) => (
            <Rise key={d.key} i={di} style={{ gap: 10 }}>
              <SectionLabel>{dayTitle(d.key)}</SectionLabel>
              <View style={{ gap: 10 }}>
                {d.notes.map((n) => (
                  <NoteCard key={n.id} note={n} />
                ))}
              </View>
            </Rise>
          ))}
          {!days.length ? (
            <Rise style={[styles.empty, { borderColor: colors.border }]}>
              <T variant="headline" align="center">
                {query ? 'Nothing matches that' : folder ? `Nothing in ${folder} yet` : 'No notes yet'}
              </T>
              <T variant="footnote" tone="secondary" align="center" style={{ maxWidth: 280 }}>
                {query ? 'Try a name, a company or a number.' : 'Tap Record to capture a voice note, or the pen to write one.'}
              </T>
            </Rise>
          ) : null}
        </View>
      </TabScreen>
      <RecordDock />
    </View>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 44, borderRadius: radius.sm + 2, paddingHorizontal: 14 },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 32, paddingHorizontal: 20, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed' },
});
