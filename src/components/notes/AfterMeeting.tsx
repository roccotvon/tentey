import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { TentTile } from '@/components/brand/TentMark';
import { Rich } from '@/components/notes/Rich';
import { PressableScale, T } from '@/components/ui';
import { Check, Mail, Users, X } from '@/components/ui/icons';
import { noteTodos } from '@/domain/blocks';
import { todoOwner } from '@/features/listen/writeUp';
import { cancelTodo } from '@/services/notify';
import { useNotes } from '@/state/notes';
import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

import { fadeIn } from './Rise';

const FRESH_MS = 18 * 3_600_000;

/**
 * Right after a meeting, the one thing to do next: the action items Tentey heard and one button
 * that sends everyone the follow-up. Goes away once it's sent or waved off.
 */
export function AfterMeeting() {
  const { colors } = useTheme();
  const notes = useNotes((s) => s.notes);
  const update = useNotes((s) => s.update);
  const toggleTodo = useNotes((s) => s.toggleTodo);
  const note = useMemo(
    () =>
      notes
        .filter((n) => n.source === 'heard' && n.status === 'ready' && !n.followUp && n.endedAt > Date.now() - FRESH_MS)
        .sort((a, b) => b.endedAt - a.endedAt)[0],
    [notes],
  );
  if (!note) return null;
  const open = noteTodos(note).filter((t) => !t.done);
  const ink = colors.accent;
  const onInk = colors.onAccent;
  const mins = Math.max(1, Math.round((Date.now() - note.endedAt) / 60_000));
  const ago = mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} hr ago`;

  return (
    <Animated.View entering={fadeIn} style={[styles.card, { backgroundColor: ink }]}>
      <View style={styles.top}>
        <TentTile size={30} inverted />
        <View style={{ flex: 1 }}>
          <T variant="caption" style={{ color: onInk, opacity: 0.6 }}>
            Meeting ended {ago}
          </T>
          <T variant="headline" numberOfLines={2} style={{ color: onInk }}>
            {note.title}
          </T>
        </View>
        <PressableScale haptic="tick" onPress={() => update(note.id, { followUp: 'skipped' })} accessibilityLabel="Not now" hitSlop={10}>
          <X size={18} color={onInk} strokeWidth={1.8} style={{ opacity: 0.5 }} />
        </PressableScale>
      </View>

      {open.length ? (
        <View style={{ gap: 8 }}>
          {open.slice(0, 3).map((t) => {
            const owner = todoOwner(t.text, note.people);
            return (
              <View key={t.id} style={styles.item}>
                <PressableScale
                  haptic="tick"
                  hitSlop={10}
                  onPress={() => (toggleTodo(note.id, t.id), void cancelTodo(t.id))}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: false }}
                  accessibilityLabel={`Done: ${t.text}`}
                  style={[styles.box, { borderColor: onInk }]}
                >
                  <Check size={10} color={ink} />
                </PressableScale>
                <View style={{ flex: 1, gap: 2 }}>
                  <Rich text={t.text} variant="callout" numberOfLines={2} style={{ color: onInk }} />
                  {owner ? (
                    <T variant="caption" style={{ color: onInk, opacity: 0.55 }}>
                      {owner}
                    </T>
                  ) : null}
                </View>
              </View>
            );
          })}
          {open.length > 3 ? (
            <T variant="caption" style={{ color: onInk, opacity: 0.55 }}>
              +{open.length - 3} more
            </T>
          ) : null}
        </View>
      ) : note.summary ? (
        <Rich text={note.summary} variant="callout" numberOfLines={3} style={{ color: onInk, opacity: 0.85 }} />
      ) : null}

      <View style={styles.actions}>
        <PressableScale haptic="tick" onPress={() => router.push({ pathname: '/compose', params: { noteId: note.id } })} style={[styles.primary, { backgroundColor: onInk }]} accessibilityLabel="Send the follow-up">
          <Mail size={17} color={ink} strokeWidth={2} />
          <T variant="callout" weight="600" style={{ color: ink }}>
            Send the follow-up
          </T>
        </PressableScale>
        <PressableScale haptic="tick" onPress={() => router.push({ pathname: '/share/[id]', params: { id: note.id } })} style={[styles.secondary, { borderColor: onInk }]} accessibilityLabel="Share with your team">
          <Users size={18} color={onInk} strokeWidth={1.8} />
        </PressableScale>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderCurve: 'continuous', padding: 18, gap: 16 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  box: { width: 16, height: 16, borderRadius: 5, borderWidth: 1.5, marginTop: 3, opacity: 0.6, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: 10 },
  primary: { flex: 1, height: 50, borderRadius: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  secondary: { width: 50, height: 50, borderRadius: 25, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', opacity: 0.9 },
});
