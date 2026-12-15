import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { PressableScale, T } from '@/components/ui';
import { CalendarPlus, Check } from '@/components/ui/icons';
import { storage } from '@/lib/storage';
import { addEvent, deleteEvent, lastPlacement } from '@/services/calendar';
import type { EventCard } from '@/services/social';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Which team events you added to your calendar (by message), so the card shows it next time too. */
const added = create<{ byMessage: Record<string, { id: string; calendar?: string }>; set: (msg: string, v: { id: string; calendar?: string } | null) => void }>()(
  persist(
    (set) => ({
      byMessage: {},
      set: (msg, v) =>
        set((s) => {
          const next = { ...s.byMessage };
          if (v) next[msg] = v;
          else delete next[msg];
          return { byMessage: next };
        }),
    }),
    { name: 'tentey.team-events', storage: createJSONStorage(() => storage) },
  ),
);

const when = (start: string, end: string) => {
  const a = new Date(start);
  const b = new Date(end);
  const day = a.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const t = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${day}, ${t(a)} – ${t(b)}`;
};

/**
 * An event an agent set up for the team: what, when and where, and one tap to put it on your own
 * calendar (each person adds it for themselves; Undo takes it off again).
 */
export function TeamEvent({ messageId, e }: { messageId: string; e: EventCard }) {
  const { colors } = useTheme();
  const mine = added((s) => s.byMessage[messageId]);
  const [busy, setBusy] = useState(false);
  const past = Date.parse(e.end) < Date.now();

  const add = async () => {
    setBusy(true);
    try {
      const id = await addEvent({ title: e.title, start: new Date(e.start), end: new Date(e.end), location: e.location });
      if (!id) {
        toast('Connect a calendar first', { tone: 'warn' });
        router.push('/schedule');
        return;
      }
      const calendar = lastPlacement()?.calendar;
      added.getState().set(messageId, { id, calendar });
      toast(calendar ? `Added to ${calendar}` : 'Added to your calendar', { tone: 'done' });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t add it', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    if (!mine) return;
    setBusy(true);
    try {
      await deleteEvent(mine.id);
    } catch {
      // Already gone from the calendar: forget it here too.
    }
    added.getState().set(messageId, null);
    setBusy(false);
  };

  return (
    <Animated.View entering={FadeIn.duration(220)} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.top}>
        <CalendarPlus size={16} color={colors.text} strokeWidth={1.8} />
        <T variant="caption" tone="tertiary">
          Event for the team
        </T>
      </View>
      <T variant="headline" numberOfLines={2}>
        {e.title}
      </T>
      <T variant="footnote" tone="secondary">
        {when(e.start, e.end)}
        {e.location ? `  ·  ${e.location}` : ''}
      </T>
      {past ? null : mine ? (
        <View style={styles.row}>
          <View style={[styles.done, { backgroundColor: colors.surface2 }]}>
            <Check size={14} color={colors.text} strokeWidth={2.2} />
            <T variant="footnote" weight="600">
              {mine.calendar ? `On ${mine.calendar}` : 'On your calendar'}
            </T>
          </View>
          <PressableScale haptic="tick" disabled={busy} onPress={() => void undo()} hitSlop={8} accessibilityLabel={`Take ${e.title} off your calendar`}>
            <T variant="footnote" weight="600" tone="secondary">
              Undo
            </T>
          </PressableScale>
        </View>
      ) : (
        <PressableScale haptic="tick" disabled={busy} onPress={() => void add()} style={[styles.add, { backgroundColor: colors.accent }]} accessibilityLabel={`Add ${e.title} to my calendar`}>
          <T variant="footnote" weight="600" style={{ color: colors.onAccent }}>
            {busy ? 'Adding…' : 'Add to my calendar'}
          </T>
        </PressableScale>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { width: '82%', borderRadius: 18, padding: 14, gap: 5, borderWidth: StyleSheet.hairlineWidth },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  done: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 7 },
  add: { alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, marginTop: 6 },
});
