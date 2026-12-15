import { StyleSheet, View } from 'react-native';

import { Button, T } from '@/components/ui';
import { CalendarDays, Check } from '@/components/ui/icons';
import type { Plan } from '@/domain/types';
import { addEvent, connectDeviceCalendars, lastPlacement, planTimes, useCalendar } from '@/services/calendar';
import { connectedCalendarProviders } from '@/services/calendarAccounts';
import { useNotes } from '@/state/notes';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

export function planLabel(p: Plan): string {
  const { start, allDay } = planTimes(p.start, p.minutes);
  const day = start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return allDay ? day : `${day}, ${start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/** A plan made in a conversation, one tap from the calendar. */
export function PlanRow({ noteId, plan, last }: { noteId: string; plan: Plan; last?: boolean }) {
  const { colors } = useTheme();
  const added = Boolean(plan.eventId);
  const add = async () => {
    // A connected Google or Outlook account is enough; only fall back to asking for the iPhone's calendars.
    if (useCalendar.getState().status !== 'granted' && !connectedCalendarProviders().length && !(await connectDeviceCalendars())) {
      toast('Allow calendar access in Settings to add events', { tone: 'warn' });
      return;
    }
    try {
      const t = planTimes(plan.start, plan.minutes);
      const note = useNotes.getState().notes.find((n) => n.id === noteId);
      const id = await addEvent({ title: plan.title, start: t.start, end: t.end, allDay: t.allDay, notes: note ? `From your Tentey note: ${note.title}` : undefined });
      if (!id) throw new Error('no calendar');
      useNotes.setState((s) => ({
        notes: s.notes.map((n) => (n.id === noteId ? { ...n, plans: (n.plans ?? []).map((p) => (p.id === plan.id ? { ...p, eventId: id } : p)) } : n)),
      }));
      toast(lastPlacement() ? `Added to ${lastPlacement()!.calendar}` : 'Added to your calendar');
    } catch {
      toast('Couldn’t add it to your calendar', { tone: 'warn' });
    }
  };
  return (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      <CalendarDays size={18} color={colors.textSecondary} strokeWidth={1.7} />
      <View style={{ flex: 1, gap: 1 }}>
        <T variant="callout" weight="500" numberOfLines={2}>
          {plan.title}
        </T>
        <T variant="caption" tone="tertiary">
          {planLabel(plan)}
        </T>
      </View>
      {added ? (
        <View style={styles.added}>
          <Check size={14} color={colors.textSecondary} strokeWidth={2.4} />
          <T variant="caption" tone="secondary">
            Added
          </T>
        </View>
      ) : (
        <Button label="Add" size="sm" onPress={add} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  added: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6 },
});
