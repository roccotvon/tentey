import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { NoteCard } from '@/components/notes/NoteCard';
import { Chip, Reveal, IconButton, PageHeader, SectionLabel, T, TabScreen } from '@/components/ui';
import { PenLine, Search, X } from '@/components/ui/icons';
import { noteHaystack } from '@/domain/blocks';
import type { Note } from '@/domain/types';
import { addDays, todayKey } from '@/lib/time';
import { noteDay, useNotes } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { useTheme } from '@/theme/ThemeProvider';
import { space, type as typeScale } from '@/theme/tokens';

function dayTitle(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d).toLocaleDateString([], { day: 'numeric', month: 'long' });
  const name = key === todayKey() ? 'Today' : key === addDays(todayKey(), -1) ? 'Yesterday' : new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'long' });
  return `${name} · ${date}`;
}

/** Every note, newest day first, filed in folders. Search reads titles, summaries and every line. */
export default function Notes() {
  const { colors } = useTheme();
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
    <TabScreen gap={22} contentStyle={{ paddingHorizontal: 0 }}>
      <View style={{ paddingHorizontal: space.gutter, gap: 14 }}>
        <PageHeader
          title="Notes"
          right={
            <>
              <IconButton icon={searching ? X : Search} label={searching ? 'Close search' : 'Search'} onPress={() => (setSearching(!searching), setQuery(''))} />
              <IconButton icon={PenLine} label="New note" variant="accent" onPress={write} />
            </>
          }
        />
        {searching ? (
          <View style={[styles.search, { backgroundColor: colors.surface }]}>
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
          </View>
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

      <View style={{ paddingHorizontal: space.gutter, gap: 22 }}>
        {days.map((d) => (
          <View key={d.key} style={{ gap: 10 }}>
            <SectionLabel>{dayTitle(d.key)}</SectionLabel>
            <View style={{ gap: 10 }}>
              {d.notes.map((n, i) => (
                <Reveal key={n.id} i={i + 2}>
                  <NoteCard note={n} />
                </Reveal>
              ))}
            </View>
          </View>
        ))}
        {!days.length ? (
          <View style={{ paddingTop: 40, gap: 6, alignItems: 'center' }}>
            <T variant="serifSmall" align="center">
              {query ? 'Nothing matches that' : folder ? `Nothing in ${folder} yet` : 'No notes yet'}
            </T>
            <T variant="footnote" tone="secondary" align="center" style={{ maxWidth: 280 }}>
              {query ? 'Try a name, a company or a number.' : 'Turn on Tentey before a meeting, or tap the pen to write one.'}
            </T>
          </View>
        ) : null}
      </View>
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 44, borderRadius: 14, paddingHorizontal: 14 },
});
