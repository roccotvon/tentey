import { StyleSheet, View } from 'react-native';

import { PressableScale, T } from '@/components/ui';
import { Check } from '@/components/ui/icons';
import { plain } from '@/domain/blocks';
import type { Block } from '@/domain/types';
import { initials, todoOwner } from '@/features/listen/writeUp';
import { cancelTodo, remindTodo } from '@/services/notify';
import { useNotes } from '@/state/notes';
import { useTheme } from '@/theme/ThemeProvider';

import { Rich } from './Rich';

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
      scaleTo={0.92}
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

/** Who owns an action item, as a small round badge with their initials and name. */
export function OwnerTag({ name }: { name: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.owner}>
      <View style={[styles.badge, { backgroundColor: colors.surface3 }]}>
        <T variant="caption" style={{ fontSize: 9, lineHeight: 11 }}>
          {initials(name)}
        </T>
      </View>
      <T variant="caption" tone="secondary" numberOfLines={1}>
        {name}
      </T>
    </View>
  );
}

/**
 * An action item: the checkbox, the task, then who owns it, when it's due and (on Home) which note
 * it came from. Checking it updates the note and its reminder. `onPress` opens it for editing.
 */
export function TodoRow({
  noteId,
  todo,
  from,
  people,
  last,
  onToggle,
  onPress,
}: {
  noteId: string;
  todo: Block;
  from?: string;
  people?: string[];
  last?: boolean;
  /** Replaces the default toggle (the note screen keeps its own copy of the blocks in step). */
  onToggle?: () => void;
  onPress?: () => void;
}) {
  const { colors } = useTheme();
  const toggle = useNotes((s) => s.toggleTodo);
  const owner = todoOwner(todo.text, people);
  const meta = [todo.due ? dueLabel(todo.due) : null, from].filter(Boolean).join('  ·  ');
  const check =
    onToggle ??
    (() => {
      toggle(noteId, todo.id);
      if (!todo.done) void cancelTodo(todo.id);
      else void remindTodo(noteId, { ...todo, done: false });
    });
  const body = (
    <View style={{ flex: 1, gap: 4 }}>
      <Rich text={todo.text} variant="callout" tone={todo.done ? 'tertiary' : 'primary'} style={todo.done ? { textDecorationLine: 'line-through' } : undefined} />
      {owner || meta ? (
        <View style={styles.metaRow}>
          {owner ? <OwnerTag name={owner} /> : null}
          {meta ? (
            <T variant="caption" tone="tertiary" numberOfLines={1} style={{ flexShrink: 1 }}>
              {meta}
            </T>
          ) : null}
        </View>
      ) : null}
    </View>
  );
  return (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      <Checkbox done={todo.done} label={plain(todo.text)} onPress={check} />
      {onPress ? (
        <PressableScale haptic="tick" scaleTo={0.99} onPress={onPress} onLongPress={onPress} accessibilityLabel={`Edit ${plain(todo.text)}`} style={{ flex: 1 }}>
          {body}
        </PressableScale>
      ) : (
        body
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  owner: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: 160 },
  badge: { width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});
