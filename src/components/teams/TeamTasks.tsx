import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { PressableScale, T } from '@/components/ui';
import { Check, ListChecks, Square } from '@/components/ui/icons';
import { block } from '@/domain/blocks';
import type { Note } from '@/domain/types';
import { uid } from '@/lib/id';
import { storage } from '@/lib/storage';
import { people, type TasksCard } from '@/services/social';
import { useNotes } from '@/state/notes';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Which task cards you accepted (by message), and the note the tasks went into. */
const accepted = create<{ byMessage: Record<string, string>; set: (msg: string, noteId: string | null) => void }>()(
  persist(
    (set) => ({
      byMessage: {},
      set: (msg, noteId) =>
        set((s) => {
          const next = { ...s.byMessage };
          if (noteId) next[msg] = noteId;
          else delete next[msg];
          return { byMessage: next };
        }),
    }),
    { name: 'tentey.team-tasks', storage: createJSONStorage(() => storage) },
  ),
);

const dueLine = (due?: string) => {
  if (!due) return '';
  const d = new Date(`${due}T12:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
};

/**
 * Tasks an agent handed to one person (with a briefing): the list, and for that person one tap
 * to accept them, which puts them in a note of their own as to-dos (they show on Home with the
 * rest). Everyone else sees whose they are.
 */
export function TeamTasks({ messageId, card, me, from, onAccepted }: { messageId: string; card: TasksCard; me?: string; from: string; onAccepted?: () => void }) {
  const { colors } = useTheme();
  const person = people((s) => s.byId[card.for]);
  const forName = person?.name || (person ? `@${person.username}` : 'a teammate');
  const noteId = accepted((s) => s.byMessage[messageId]);
  const stillThere = useNotes((s) => (noteId ? s.notes.some((n) => n.id === noteId) : false));
  const [busy, setBusy] = useState(false);
  const mine = Boolean(me && card.for === me);
  const items = (Array.isArray(card.items) ? card.items : []).filter((t) => t && typeof t.title === 'string' && t.title.trim()).slice(0, 10);
  if (!items.length) return null;

  const accept = () => {
    if (busy || noteId) return;
    setBusy(true);
    const now = Date.now();
    const note: Note = {
      id: uid('note'),
      status: 'ready',
      source: 'written',
      startedAt: now,
      endedAt: now,
      updatedAt: now,
      seconds: 0,
      title: card.title.trim().slice(0, 120) || 'Tasks',
      kind: 'other',
      summary: `Tasks from ${from}`,
      blocks: items.map((t) => block('todo', t.title.trim().slice(0, 140), { done: false, ...(t.due ? { due: t.due } : {}) })),
      people: [],
      remember: [],
      edited: true,
    };
    useNotes.getState().add(note);
    accepted.getState().set(messageId, note.id);
    onAccepted?.();
    toast(items.length === 1 ? 'Added to your to-dos' : `${items.length} tasks added to your to-dos`, { tone: 'done' });
    setBusy(false);
  };

  return (
    <Animated.View entering={FadeIn.duration(220)} style={[styles.card, { backgroundColor: colors.bg, borderColor: colors.border }]}>
      <View style={styles.top}>
        <ListChecks size={16} color={colors.text} strokeWidth={1.8} />
        <T variant="caption" tone="tertiary">
          {mine ? 'Tasks for you' : `Tasks for ${forName}`}
        </T>
      </View>
      <View style={styles.list}>
        {items.map((t, i) => (
          <View key={`${i}-${t.title}`} style={styles.item}>
            {noteId && mine ? <Check size={15} color={colors.text} strokeWidth={2.2} /> : <Square size={15} color={colors.textTertiary} strokeWidth={1.8} />}
            <View style={styles.itemText}>
              <T variant="footnote">{t.title}</T>
              {t.due ? (
                <T variant="caption" tone="tertiary">
                  Due {dueLine(t.due)}
                </T>
              ) : null}
            </View>
          </View>
        ))}
      </View>
      {!mine ? null : noteId ? (
        <View style={styles.row}>
          <View style={[styles.done, { backgroundColor: colors.surface2 }]}>
            <Check size={14} color={colors.text} strokeWidth={2.2} />
            <T variant="footnote" weight="600">
              In your to-dos
            </T>
          </View>
          {stillThere ? (
            <PressableScale haptic="tick" onPress={() => router.push({ pathname: '/note/[id]', params: { id: noteId } })} hitSlop={8} accessibilityLabel="Open the note with these tasks">
              <T variant="footnote" weight="600" tone="secondary">
                Open
              </T>
            </PressableScale>
          ) : null}
        </View>
      ) : (
        <PressableScale haptic="tick" disabled={busy} onPress={accept} style={[styles.add, { backgroundColor: colors.text }]} accessibilityLabel={`Accept ${items.length === 1 ? 'this task' : `these ${items.length} tasks`}`}>
          <T variant="footnote" weight="600" style={{ color: colors.bg }}>
            {items.length === 1 ? 'Accept task' : `Accept ${items.length} tasks`}
          </T>
        </PressableScale>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { width: '82%', borderRadius: 18, padding: 14, gap: 8, borderWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  list: { gap: 8 },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  itemText: { flex: 1, gap: 1, marginTop: -1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
  done: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 7 },
  add: { alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9, marginTop: 2 },
});
