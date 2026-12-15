import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { TentTile } from '@/components/brand/TentMark';
import { Rich } from '@/components/notes/Rich';
import { PressableScale, T } from '@/components/ui';
import { Check, Mail, Users, X } from '@/components/ui/icons';
import { noteTodos } from '@/domain/blocks';
import { useNotes } from '@/state/notes';
import { useTheme } from '@/theme/ThemeProvider';

const FRESH_MS = 18 * 3_600_000;

/**
 * Right after a meeting, the one thing to do next: the action items Tentey heard and one button
 * that sends everyone the follow-up. Goes away once it's sent or waved off.
 */
export function AfterMeeting() {
  const { colors } = useTheme();
  const notes = useNotes((s) => s.notes);
  const update = useNotes((s) => s.update);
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
    <View style={[styles.card, { backgroundColor: ink }]}>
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
          {open.slice(0, 3).map((t) => (
            <View key={t.id} style={styles.item}>
              <View style={[styles.box, { borderColor: onInk }]}>
                <Check size={10} color={ink} />
              </View>
              <Rich text={t.text} variant="callout" numberOfLines={2} style={{ color: onInk, flex: 1 }} />
              {t.due ? (
                <T variant="caption" style={{ color: onInk, opacity: 0.55 }}>
                  {t.due}
                </T>
              ) : null}
            </View>
          ))}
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
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderCurve: 'continuous', padding: 18, gap: 16 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  box: { width: 16, height: 16, borderRadius: 5, borderWidth: 1.5, marginTop: 3, opacity: 0.6, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: 10 },
  primary: { flex: 1, height: 50, borderRadius: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  secondary: { width: 50, height: 50, borderRadius: 25, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', opacity: 0.9 },
});
