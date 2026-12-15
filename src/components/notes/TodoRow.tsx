import { StyleSheet, View } from 'react-native';

import { PressableScale, T } from '@/components/ui';
import { Check } from '@/components/ui/icons';
import type { Block } from '@/domain/types';
import { cancelTodo, remindTodo } from '@/services/notify';
import { useNotes } from '@/state/notes';
import { useTheme } from '@/theme/ThemeProvider';

/** "Dec 18", "Today 3:00 PM", "Tomorrow" for a due date. */
export function dueLabel(due: string): string {
  const [y, m, d] = due.slice(0, 10).split('-').map(Number);
  const day = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  const name = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : day.toLocaleDateString([], { month: 'short', day: 'numeric' });
  if (due.length <= 10) return name;
  const [hh, mm] = due.slice(11, 16).split(':').map(Number);
  return `${name} ${new Date(y, m - 1, d, hh, mm).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/** A square checkbox. */
export function Checkbox({ done, onPress, label }: { done?: boolean; onPress: () => void; label: string }) {
  const { colors } = useTheme();
  return (
    <PressableScale
      haptic="tick"
      scaleTo={0.85}
      hitSlop={10}
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: !!done }}
      accessibilityLabel={label}
      style={[styles.box, { borderColor: done ? colors.text : colors.borderStrong, backgroundColor: done ? colors.text : 'transparent' }]}
    >
      {done ? <Check size={12} color={colors.bg} strokeWidth={3} /> : null}
    </PressableScale>
  );
}

/** An action item from a note, with where it came from. Checking it updates the note and its reminder. */
export function TodoRow({ noteId, todo, from, last }: { noteId: string; todo: Block; from?: string; last?: boolean }) {
  const { colors } = useTheme();
  const toggle = useNotes((s) => s.toggleTodo);
  const sub = [todo.due ? dueLabel(todo.due) : null, from].filter(Boolean).join('  ·  ');
  return (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      <Checkbox
        done={todo.done}
        label={todo.text}
        onPress={() => {
          toggle(noteId, todo.id);
          if (!todo.done) void cancelTodo(todo.id);
          else void remindTodo(noteId, { ...todo, done: false });
        }}
      />
      <View style={{ flex: 1, gap: 1 }}>
        <T variant="callout" tone={todo.done ? 'tertiary' : 'primary'} style={todo.done ? { textDecorationLine: 'line-through' } : undefined}>
          {todo.text}
        </T>
        {sub ? (
          <T variant="caption" tone="tertiary" numberOfLines={1}>
            {sub}
          </T>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
});
