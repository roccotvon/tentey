import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';

import { PressableScale, T } from '@/components/ui';
import { CalendarDays, Check, ListChecks } from '@/components/ui/icons';
import { DONE, displayName, dueLabel, firstName, initials, type TaskCard as Card } from '@/lib/tasks';
import { people, type Profile, type Reaction } from '@/services/social';
import { toast } from '@/state/ui';
import { haptics } from '@/theme/haptics';
import { useTheme } from '@/theme/ThemeProvider';

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Someone in the chat by id: from the chat's members, else anyone the app has seen. */
function usePerson(id: string | null | undefined, members: Profile[] | undefined): Profile | null {
  const seen = people((s) => (id ? s.byId[id] : undefined));
  if (!id) return null;
  return members?.find((p) => p.id === id) ?? seen ?? null;
}

/** Who ticked it, first ticker first: "Sam Rivera", "Sam and you", "Sam and 2 others". */
function useDoneBy(ticks: Reaction[], me: string | undefined, members: Profile[] | undefined): string {
  const byId = people((s) => s.byId);
  // Reactions come newest first, so the first to tick is last.
  const ids = [...new Set([...ticks].reverse().map((r) => r.user_id))];
  const name = (id: string | null) => {
    if (id && id === me) return 'you';
    const p = members?.find((x) => x.id === id) ?? (id ? byId[id] : null);
    // One name in full; two or more by first name, so the line stays short.
    return ids.length > 1 ? firstName(p) : displayName(p);
  };
  if (!ids.length) return '';
  if (ids.length === 1) return name(ids[0]);
  if (ids.length === 2) return `${name(ids[0])} and ${name(ids[1])}`;
  return `${name(ids[0])} and ${ids.length - 1} others`;
}

/**
 * A task in the chat: what needs doing, who's on it and by when, with a round tick anyone in the chat
 * can tap. Done is a ✓ reaction; only the people who ticked it can untick it.
 */
export function TaskCard({
  card,
  author,
  mine,
  showAuthor,
  createdAt,
  ticks,
  me,
  members,
  onToggle,
}: {
  card: Card;
  /** Who posted it, for the line above. */
  author: string;
  mine: boolean;
  showAuthor: boolean;
  createdAt: string;
  /** The ✓ reactions on it. */
  ticks: Reaction[];
  me?: string;
  members?: Profile[];
  onToggle?: () => void;
}) {
  const { colors } = useTheme();
  const who = usePerson(card.assignee, members);
  const due = dueLabel(card.due);
  const done = ticks.length > 0;
  const byMe = Boolean(me && ticks.some((r) => r.user_id === me));
  const doneBy = useDoneBy(ticks, me, members);
  const late = Boolean(due?.late && !done);
  const forMe = Boolean(me && card.assignee === me);

  // The tick pops when it fills.
  const pop = useSharedValue(1);
  const was = useRef(done);
  useEffect(() => {
    // Only when it changes to done, not when a done task scrolls into view.
    if (done && !was.current) pop.value = withSequence(withTiming(1.18, { duration: 110 }), withSpring(1, { damping: 12, stiffness: 260 }));
    was.current = done;
  }, [done, pop]);
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));

  const tap = () => {
    if (!onToggle) return;
    if (done && !byMe) {
      haptics.warning();
      toast(`Only ${doneBy} can untick this.`);
      return;
    }
    if (!done) haptics.success();
    else haptics.tick();
    onToggle();
  };

  const align = mine ? 'flex-end' : 'flex-start';
  return (
    <View style={{ alignItems: align, gap: 4 }}>
      {showAuthor ? (
        <T variant="caption" tone="tertiary" style={{ paddingHorizontal: 4 }}>
          {author}  ·  {clock(createdAt)}
        </T>
      ) : null}
      <View
        style={[styles.card, { backgroundColor: colors.bgElevated, borderColor: forMe && !done ? colors.borderStrong : colors.border }]}
        accessible={false}
      >
        <PressableScale
          haptic={false}
          scaleTo={0.88}
          hitSlop={10}
          onPress={onToggle ? tap : undefined}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done, disabled: done && !byMe }}
          accessibilityLabel={card.title}
          accessibilityHint={done ? (byMe ? 'Double tap to mark it not done' : `Done by ${doneBy}`) : 'Double tap to mark it done'}
          style={styles.tickHit}
        >
          <Animated.View
            style={[
              styles.tick,
              popStyle,
              done ? { backgroundColor: colors.accent, borderColor: colors.accentEdge } : { borderColor: colors.borderStrong, backgroundColor: colors.bg },
            ]}
          >
            {done ? <Check size={14} color={colors.onAccent} strokeWidth={3} /> : null}
          </Animated.View>
        </PressableScale>
        <View style={styles.main}>
          <View style={styles.kindRow}>
            <ListChecks size={11} color={colors.textTertiary} strokeWidth={2.2} />
            <T variant="caption" tone="tertiary" weight="600" style={styles.kind}>
              {forMe && !done ? 'TASK FOR YOU' : 'TASK'}
            </T>
          </View>
          <T
            variant="callout"
            weight="600"
            tone={done ? 'tertiary' : 'primary'}
            style={done ? styles.struck : undefined}
          >
            {card.title}
          </T>
          <View style={styles.meta}>
            <View style={[styles.chip, { backgroundColor: colors.surface }]}>
              {who ? (
                <View style={[styles.face, { backgroundColor: colors.surface3 }]}>
                  <T variant="caption" weight="600" style={styles.faceText}>
                    {initials(displayName(who))}
                  </T>
                </View>
              ) : null}
              <T variant="caption" weight="500" tone={who ? 'primary' : 'secondary'} numberOfLines={1} style={styles.chipText}>
                {who ? (who.id === me ? 'You' : displayName(who)) : 'Anyone'}
              </T>
            </View>
            {due ? (
              <View style={[styles.chip, { backgroundColor: late ? colors.accent : colors.surface }]}>
                <CalendarDays size={12} color={late ? colors.onAccent : colors.textSecondary} strokeWidth={2} />
                <T variant="caption" weight="500" style={[styles.chipText, { color: late ? colors.onAccent : done ? colors.textTertiary : colors.text }]}>
                  {late ? `Overdue · ${due.text}` : due.text}
                </T>
              </View>
            ) : null}
          </View>
          {done ? (
            <T variant="caption" tone="secondary" numberOfLines={1}>
              Done by {doneBy}
            </T>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** Under the Tasks agent's list: post each line as its own task card. */
export function AddTasksButton({ count, other, busy, onPress }: { count: number; other: boolean; busy: boolean; onPress?: () => void }) {
  const { colors } = useTheme();
  const label = !count ? 'Added as tasks' : busy ? 'Adding…' : count === 1 ? (other ? 'Add the other one as a task' : 'Add it as a task') : other ? `Add the other ${count} as tasks` : `Add these ${count} as tasks`;
  return (
    <PressableScale
      haptic="tick"
      disabled={!count || busy || !onPress}
      onPress={onPress}
      accessibilityLabel={label}
      style={[styles.add, { backgroundColor: count ? colors.accent : colors.surface }]}
    >
      {count ? <ListChecks size={15} color={colors.onAccent} strokeWidth={1.9} /> : <Check size={15} color={colors.textSecondary} strokeWidth={2} />}
      <T variant="footnote" weight="600" style={{ color: count ? colors.onAccent : colors.textSecondary }}>
        {label}
      </T>
    </PressableScale>
  );
}

export { DONE };

const styles = StyleSheet.create({
  card: { width: '86%', maxWidth: 420, flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 18, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, paddingVertical: 12, paddingLeft: 10, paddingRight: 14 },
  tickHit: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  tick: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  main: { flex: 1, gap: 5, paddingTop: 1 },
  kindRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  kind: { fontSize: 10, letterSpacing: 0.8 },
  struck: { textDecorationLine: 'line-through' },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 24, borderRadius: 12, paddingHorizontal: 8, maxWidth: '100%' },
  chipText: { flexShrink: 1 },
  face: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', marginLeft: -4 },
  faceText: { fontSize: 9, lineHeight: 11 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9 },
});

/** The composer's task button, beside the Tentey one. */
export function NewTaskButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <PressableScale
      haptic="tick"
      scaleTo={0.92}
      hitSlop={6}
      onPress={onPress}
      accessibilityLabel="New task"
      accessibilityHint="Posts a task anyone here can tick off"
      style={[newStyles.button, { backgroundColor: colors.surface }]}
    >
      <ListChecks size={19} color={colors.text} strokeWidth={1.8} />
    </PressableScale>
  );
}

const newStyles = StyleSheet.create({
  button: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
