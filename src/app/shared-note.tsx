import { router } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LiveDocScreen } from '@/components/live/LiveDocScreen';
import { Button, IconButton, T } from '@/components/ui';
import { ChevronLeft } from '@/components/ui/icons';
import { block } from '@/domain/blocks';
import { useNotes } from '@/state/notes';
import { toast, useUI } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/** A note someone shared into a team, read-only, with a button to keep your own copy. */
export default function SharedNoteScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const viewing = useUI((s) => s.viewing);
  if (!viewing) return null;
  const { note, from } = viewing;
  // A note shared as a live team doc opens for everyone in the team to edit together.
  if (note.doc) return <LiveDocScreen id={note.doc} />;

  const keep = () => {
    const id = useNotes.getState().create();
    useNotes.getState().update(id, {
      title: note.title,
      summary: note.summary,
      kind: note.kind,
      people: note.people,
      startedAt: note.startedAt,
      blocks: note.blocks.map((b) => block(b.type, b.text, b.type === 'todo' ? { done: false, ...(b.due ? { due: b.due } : {}) } : {})),
      updatedAt: Date.now(),
    });
    toast('Saved to your notes');
    router.replace(`/note/${id}`);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingTop: insets.top + 6, paddingHorizontal: space.gutter + 2, paddingBottom: insets.bottom + 40, gap: 18 }}>
      <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} style={{ marginLeft: -2 }} />
      <T variant="serifTitle">{note.title || 'Untitled'}</T>
      <T variant="footnote" tone="tertiary">
        Shared by {from} · {new Date(note.startedAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
      </T>
      {note.summary ? (
        <T variant="callout" tone="secondary" style={{ fontSize: 16, lineHeight: 24 }}>
          {note.summary}
        </T>
      ) : null}
      <View style={{ gap: 4 }}>
        {note.blocks.map((b, i) =>
          b.type === 'h' ? (
            <T key={b.id} variant="headline" style={{ fontSize: 19, marginTop: i ? 16 : 0 }}>
              <T variant="headline" tone="tertiary" style={{ fontSize: 19 }}>
                #{'  '}
              </T>
              {b.text}
            </T>
          ) : (
            <View key={b.id} style={styles.line}>
              <T tone="tertiary" style={{ width: 20 }}>
                {b.type === 'li' ? '•' : b.type === 'todo' ? (b.done ? '☑' : '☐') : ''}
              </T>
              <T variant="body" style={{ flex: 1, fontSize: 16.5, lineHeight: 25 }}>
                {b.text}
              </T>
            </View>
          ),
        )}
      </View>
      <Button label="Save a copy to my notes" variant="secondary" onPress={keep} style={{ marginTop: 10 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'flex-start' },
});
