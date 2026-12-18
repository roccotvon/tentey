import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Button, Chip, PageHeader, SectionLabel, SheetScreen, T } from '@/components/ui';
import { CalendarDays } from '@/components/ui/icons';
import { displayName, dueLabel, firstName, fromDay, dayOf, inDays, nextWeekday, TITLE_MAX, today } from '@/lib/tasks';
import { useAuth } from '@/services/auth';
import { teamMembers, type Profile } from '@/services/social';
import { postTask } from '@/services/tasks';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';

/**
 * A new task for a chat (`id`; `channel` is the channel, none is General): what needs doing, who's on
 * it and by when. It posts as a card anyone in the chat can tick off.
 */
export default function NewTask() {
  const { id, channel, title: given } = useLocalSearchParams<{ id?: string; channel?: string; title?: string }>();
  const { colors, isDark } = useTheme();
  const { user } = useAuth();
  const [title, setTitle] = useState(given ?? '');
  const [assignee, setAssignee] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [members, setMembers] = useState<Profile[]>([]);
  useEffect(() => {
    if (id) void teamMembers(id).then(setMembers, () => {});
  }, [id]);

  // You first ("Me"), then everyone else by name.
  const others = useMemo(
    () => members.filter((p) => p.id !== user?.id).sort((a, b) => displayName(a).localeCompare(displayName(b))),
    [members, user?.id],
  );
  // Two people with the same first name get their full names.
  const label = (p: Profile) => {
    const first = firstName(p);
    return others.filter((o) => firstName(o) === first).length > 1 ? displayName(p) : first;
  };

  // "Friday" only while it's this week's Friday still to come (not today, not tomorrow).
  const friday = nextWeekday(5);
  const days: { v: string | null; label: string }[] = [
    { v: null, label: 'No date' },
    { v: today(), label: 'Today' },
    { v: inDays(1), label: 'Tomorrow' },
    ...(friday !== inDays(1) && friday < inDays(7) ? [{ v: friday, label: 'Friday' }] : []),
    { v: nextWeekday(1), label: 'Next week' },
  ];
  const custom = due !== null && !days.some((d) => d.v === due);

  const add = async () => {
    if (busy || !id) return;
    if (!title.trim()) return setProblem('Say what needs doing.');
    setBusy(true);
    setProblem('');
    try {
      await postTask(id, channel || null, { title, assignee, due }, members);
      router.back();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t add the task. Try again.');
      setBusy(false);
    }
  };

  return (
    <SheetScreen gap={22}>
      <PageHeader close title="New task" />
      <View style={[styles.field, { backgroundColor: colors.surface }]}>
        <TextInput
          autoFocus
          value={title}
          onChangeText={(t) => {
            setTitle(t.replace(/\n/g, ' '));
            setProblem('');
          }}
          placeholder="What needs doing?"
          placeholderTextColor={colors.textTertiary}
          maxLength={TITLE_MAX}
          multiline
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          onSubmitEditing={() => void add()}
          accessibilityLabel="What needs doing?"
          style={[inputType.body, styles.input, { color: colors.text }]}
        />
      </View>

      <View style={styles.group}>
        <SectionLabel>WHO</SectionLabel>
        <View style={styles.chips}>
          <Chip size="sm" label="Anyone" selected={assignee === null} onPress={() => setAssignee(null)} />
          {user ? <Chip size="sm" label="Me" selected={assignee === user.id} onPress={() => setAssignee(user.id)} /> : null}
          {others.map((p) => (
            <Chip key={p.id} size="sm" label={label(p)} selected={assignee === p.id} onPress={() => setAssignee(p.id)} />
          ))}
        </View>
      </View>

      <View style={styles.group}>
        <SectionLabel>WHEN</SectionLabel>
        <View style={styles.chips}>
          {days.map((d) => (
            <Chip
              key={d.label}
              size="sm"
              label={d.label}
              selected={due === d.v && !picking}
              onPress={() => {
                setDue(d.v);
                setPicking(false);
              }}
            />
          ))}
          <Chip
            size="sm"
            icon={CalendarDays}
            label={custom ? dueLabel(due)!.text : 'Pick a day'}
            selected={custom || picking}
            onPress={() => {
              setPicking((p) => !p);
              if (!custom) setDue(inDays(2));
            }}
          />
        </View>
        {picking && process.env.EXPO_OS !== 'web' ? (
          <DateTimePicker
            value={fromDay(due ?? inDays(2))}
            mode="date"
            display="inline"
            minimumDate={fromDay(today())}
            accentColor={colors.accent}
            themeVariant={isDark ? 'dark' : 'light'}
            onValueChange={(_, d) => setDue(dayOf(d))}
          />
        ) : null}
      </View>

      <View style={styles.foot}>
        {problem ? (
          <T variant="footnote" tone="danger" align="center">
            {problem}
          </T>
        ) : (
          <T variant="footnote" tone="tertiary" align="center">
            Anyone here can tick it off.
          </T>
        )}
        <Button label="Add task" loading={busy} disabled={busy || !title.trim()} onPress={() => void add()} />
      </View>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  field: { borderRadius: 16, borderCurve: 'continuous', paddingHorizontal: 16, paddingVertical: 12, minHeight: 56, justifyContent: 'center' },
  input: { paddingVertical: 0, paddingHorizontal: 0, maxHeight: 120 },
  group: { gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  foot: { gap: 12, marginTop: 4 },
});
