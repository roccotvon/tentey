import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { LENGTHS, lengthLabel, Stepper } from '@/components/calendar/Stepper';
import { Button, Chip, PageHeader, SheetScreen, T } from '@/components/ui';
import { addDays, fromDateKey, toDateKey, todayKey } from '@/lib/time';
import { addEvent, deleteEvent, lastPlacement, updateEvent, useCalendar } from '@/services/calendar';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';
import { alert } from '@/lib/dialog';


/** Add an event, or change or cancel one of yours. Changes go straight to the real calendar. */
export default function EventSheet() {
  // at / minutes / title: a meeting picked in Find a time.
  const { id, day, at, minutes: length, title: suggested } = useLocalSearchParams<{ id?: string; day?: string; at?: string; minutes?: string; title?: string }>();
  const { colors } = useTheme();
  const byDay = useCalendar((s) => s.byDay);
  const existing = useMemo(() => (id ? Object.values(byDay).flat().find((e) => e.id === id) : undefined), [byDay, id]);

  const initial = useMemo(() => {
    if (existing) return new Date(existing.start);
    if (at && Number.isFinite(Number(at))) return new Date(Number(at));
    const d = fromDateKey(day ?? todayKey());
    const now = new Date();
    d.setHours(Math.min(22, now.getHours() + 1), 0, 0, 0);
    return d;
  }, [existing, day, at]);

  const [title, setTitle] = useState(existing?.title ?? suggested ?? '');
  const [start, setStart] = useState(initial);
  const [minutes, setMinutes] = useState(existing ? Math.max(5, Math.round((existing.end - existing.start) / 60_000)) : Math.min(480, Math.max(5, Number(length) || 30)));
  const [busy, setBusy] = useState(false);
  const readOnly = Boolean(existing && (!existing.editable || !existing.eventId));
  // Which calendar, and for a connected account which service, so it's clear where a change goes.
  const where = existing ? [existing.calendar, existing.source === 'google' ? 'Google Calendar' : existing.source === 'microsoft' ? 'Outlook' : ''].filter(Boolean).join(' · ') : undefined;

  const shiftDay = (n: number) => setStart((d) => {
    const k = addDays(toDateKey(d), n);
    const next = fromDateKey(k);
    next.setHours(d.getHours(), d.getMinutes(), 0, 0);
    return next;
  });
  const shiftTime = (m: number) => setStart((d) => new Date(d.getTime() + m * 60_000));

  const save = async () => {
    setBusy(true);
    try {
      const end = new Date(start.getTime() + minutes * 60_000);
      if (existing?.eventId) await updateEvent(existing.eventId, { title: title.trim(), start, end });
      else if (!(await addEvent({ title: title.trim(), start, end }))) {
        toast('Connect a calendar first', { tone: 'warn' });
        return;
      }
      toast(existing ? 'Event updated' : lastPlacement() ? `Added to ${lastPlacement()!.calendar}` : 'Added to your calendar');
      router.back();
    } catch {
      toast('Your calendar didn’t accept that change', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  const cancel = () =>
    alert('Delete this event?', 'It’s removed from your calendar for everyone who sees that calendar.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteEvent(existing!.eventId!);
            toast('Event deleted');
            router.back();
          } catch {
            toast('Couldn’t delete it', { tone: 'warn' });
          }
        },
      },
    ]);

  return (
    <SheetScreen gap={18}>
      <PageHeader close title={existing ? (readOnly ? 'Event' : 'Edit event') : 'New event'} />
      {readOnly && existing ? (
        <View style={styles.group}>
          <T variant="title3">{existing.title || 'Untitled'}</T>
          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            <Detail label="Day" value={start.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })} />
            <Detail label="Time" value={`${clock(existing.start)} – ${clock(existing.end)}`} />
            {existing.location ? <Detail label="Where" value={existing.location} /> : null}
            {where ? <Detail label="Calendar" value={where} last /> : null}
          </View>
          <T variant="footnote" tone="tertiary">
            This calendar doesn’t let Tentey make changes.
          </T>
        </View>
      ) : (
        <View style={styles.group}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Title"
            placeholderTextColor={colors.textTertiary}
            style={[inputType.body, styles.input, { color: colors.text, backgroundColor: colors.surface }]}
          />
          {where ? (
            <T variant="footnote" tone="secondary">
              {where}
            </T>
          ) : null}
        </View>
      )}
      {readOnly ? null : (
        <View style={styles.group}>
          <Stepper label="Day" value={start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} onPrev={() => shiftDay(-1)} onNext={() => shiftDay(1)} />
          <Stepper label="Starts" value={start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} onPrev={() => shiftTime(-15)} onNext={() => shiftTime(15)} />
          <View style={styles.lengths}>
            {LENGTHS.map((m) => (
              <Chip key={m} label={lengthLabel(m)} size="sm" selected={minutes === m} onPress={() => setMinutes(m)} />
            ))}
          </View>
          <Button label={existing ? 'Save changes' : 'Add to calendar'} loading={busy} disabled={!title.trim()} onPress={save} />
          {existing ? <Button label="Delete event" variant="danger" onPress={cancel} /> : null}
        </View>
      )}
    </SheetScreen>
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function Detail({ label, value, last }: { label: string; value: string; last?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.detail, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      <T variant="footnote" tone="secondary" style={{ width: 76 }}>
        {label}
      </T>
      <T variant="callout" weight="500" style={{ flex: 1 }}>
        {value}
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 14 },
  card: { borderRadius: 16, borderCurve: 'continuous', paddingHorizontal: 16 },
  detail: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 13 },
  input: { height: 52, borderRadius: 14, paddingHorizontal: 16 },
  lengths: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
