import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { PressableScale, T } from '@/components/ui';
import { CircleCheck, TriangleAlert } from '@/components/ui/icons';
import { noteTodos, notePreview } from '@/domain/blocks';
import type { Note } from '@/domain/types';
import { useTheme } from '@/theme/ThemeProvider';

import { LiveDot } from '@/components/listen/RecordCard';

import { NoteBanner } from './Banner';
import { KindIcon } from './KindIcon';
import { Rich } from './Rich';

export const timeOf = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const BUSY: Partial<Record<Note['status'], string>> = {
  listening: 'Recording…',
  transcribing: 'Writing your notes…',
  writing: 'Writing your notes…',
};

const minutes = (s: number) => (s >= 60 ? `${Math.round(s / 60)} min` : s > 0 ? '<1 min' : '');

/** One note on a list: time, folder and length over a bold title and its summary. */
export function NoteCard({ note, onPress }: { note: Note; onPress?: () => void }) {
  const { colors } = useTheme();
  const busy = BUSY[note.status];
  const failed = note.status === 'failed';
  const open = noteTodos(note).filter((t) => !t.done).length;
  const meta = [timeOf(note.startedAt), note.folder, note.source === 'heard' ? minutes(note.seconds) : 'Written'].filter(Boolean).join('  ·  ');
  const body = failed ? note.error || 'Something went wrong. Tap to retry.' : (busy ?? (note.summary || notePreview(note)));
  return (
    <PressableScale
      scaleTo={0.985}
      onPress={onPress ?? (() => router.push(`/note/${note.id}`))}
      accessibilityLabel={`${note.title || 'Untitled'}, ${meta}`}
      style={[styles.card, { backgroundColor: colors.surface }]}
    >
      {note.banner ? <NoteBanner banner={note.banner} style={styles.banner} /> : null}
      <View style={styles.top}>
        <KindIcon note={note} size={26} />
        <T variant="caption" tone="tertiary" style={{ flex: 1 }} numberOfLines={1}>
          {meta}
        </T>
        {note.status === 'listening' ? <LiveDot size={7} /> : null}
        {failed ? <TriangleAlert size={14} color={colors.danger} /> : null}
      </View>
      <T variant="headline" numberOfLines={2}>
        {note.title || 'Untitled'}
      </T>
      {body ? (
        <Rich text={body} variant="proseSmall" tone={failed ? 'danger' : 'secondary'} numberOfLines={3} />
      ) : null}
      {open && !busy ? (
        <View style={styles.foot}>
          <CircleCheck size={13} color={colors.textTertiary} strokeWidth={1.8} />
          <T variant="caption" tone="tertiary">
            {open} action item{open === 1 ? '' : 's'}
          </T>
        </View>
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, borderCurve: 'continuous', padding: 16, gap: 6, overflow: 'hidden' },
  banner: { height: 54, marginHorizontal: -16, marginTop: -16, marginBottom: 8 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
});
