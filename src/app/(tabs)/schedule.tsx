import { router } from 'expo-router';
import { Fragment, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';

import { ConnectCalendars } from '@/components/calendar/ConnectCalendars';
import { NoteCard, timeOf } from '@/components/notes/NoteCard';
import { TodoRow } from '@/components/notes/TodoRow';
import { WeekStrip } from '@/components/today/WeekStrip';
import { IconButton, PageHeader, PressableScale, SectionLabel, T, TabScreen } from '@/components/ui';
import { CalendarDays, MapPin, Plus, Users } from '@/components/ui/icons';
import type { CalEvent } from '@/domain/types';
import { formatLongDate, todayKey, type DateKey } from '@/lib/time';
import { useCalendarsOn, useDayEvents } from '@/services/calendar';
import { dueDays, dueOn, notesOn, useNotes } from '@/state/notes';
import { useTheme } from '@/theme/ThemeProvider';

const minutes = (e: CalEvent) => Math.round((e.end - e.start) / 60_000);
const length = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);

/** One event on the agenda: time on the left, a thin line in the calendar's colour, title and place. */
function EventRow({ e, i }: { e: CalEvent; i: number }) {
  const { colors } = useTheme();
  const now = Date.now();
  const live = !e.allDay && e.start <= now && e.end > now;
  const past = !e.allDay && e.end <= now;
  return (
    <Animated.View entering={FadeInDown.duration(320).delay(i * 40)}>
      <PressableScale scaleTo={0.985} haptic="tick" onPress={() => router.push({ pathname: '/event', params: { id: e.id } })} style={styles.event}>
        <View style={styles.time}>
          <T variant="footnote" weight="600" tone={past ? 'tertiary' : 'primary'}>
            {e.allDay ? 'All day' : timeOf(e.start)}
          </T>
          {!e.allDay ? (
            <T variant="caption" tone="tertiary">
              {length(minutes(e))}
            </T>
          ) : null}
        </View>
        <View style={[styles.bar, { backgroundColor: live ? colors.live : past ? colors.border : (e.color ?? colors.borderStrong) }]} />
        <View style={{ flex: 1, gap: 2, paddingVertical: 2 }}>
          <T variant="callout" weight="600" tone={past ? 'secondary' : 'primary'} numberOfLines={2}>
            {e.title}
          </T>
          {e.location || e.calendar ? (
            <View style={styles.meta}>
              {e.location ? <MapPin size={12} color={colors.textTertiary} strokeWidth={1.8} /> : null}
              <T variant="caption" tone="tertiary" numberOfLines={1} style={{ flex: 1 }}>
                {e.location || e.calendar}
              </T>
            </View>
          ) : null}
        </View>
        {live ? (
          <View style={[styles.now, { backgroundColor: colors.live }]}>
            <T variant="caption" weight="600" style={{ color: '#FFFFFF' }}>
              Now
            </T>
          </View>
        ) : null}
      </PressableScale>
    </Animated.View>
  );
}

/** A red line across the agenda where "now" falls between two events (today only). */
function NowLine() {
  const { colors } = useTheme();
  return (
    <View style={styles.nowLine} accessibilityLabel="Now">
      <View style={[styles.nowDot, { backgroundColor: colors.live }]} />
      <View style={[styles.nowRule, { backgroundColor: colors.live }]} />
    </View>
  );
}

/** Before any calendar is connected: Google, Outlook or the iPhone's own, one tap each. */
function Connect() {
  const { colors } = useTheme();
  return (
    <Animated.View entering={FadeInDown.duration(380)} style={[styles.connect, { backgroundColor: colors.surface }]}>
      <View style={[styles.connectIcon, { backgroundColor: colors.bg }]}>
        <CalendarDays size={22} color={colors.text} strokeWidth={1.7} />
      </View>
      <T variant="serif">See your day here</T>
      <T variant="callout" tone="secondary">
        Tentey names notes after your meetings, nudges you before they start, and can add events for you.
      </T>
      <View style={[styles.sources, { borderTopColor: colors.border }]}>
        <ConnectCalendars bare />
      </View>
    </Animated.View>
  );
}

/** Your calendars a day at a time, as a clean agenda, with the notes Tentey took that day. */
export default function Schedule() {
  const { colors } = useTheme();
  const on = useCalendarsOn();
  const [day, setDay] = useState<DateKey>(todayKey());
  const events = useDayEvents(day);
  const allNotes = useNotes((s) => s.notes);
  const notes = useMemo(() => notesOn(allNotes, day), [allNotes, day]);
  const isToday = day === todayKey();
  // Action items due that day (today also shows anything overdue), and the days that have some.
  const due = useMemo(() => dueOn(allNotes, day, day === todayKey()), [allNotes, day]);
  const marked = useMemo(() => dueDays(allNotes), [allNotes]);
  const allDay = events.filter((e) => e.allDay);
  const timed = events.filter((e) => !e.allDay);
  // Where the now line goes: before the first event that hasn't started yet.
  const now = Date.now();
  const nowAt = isToday ? timed.findIndex((e) => e.start > now) : -2;

  return (
    <TabScreen gap={20}>
      <PageHeader
        title="Schedule"
        sub={isToday ? `Today, ${formatLongDate(day).split(', ')[1]}` : formatLongDate(day)}
        right={
          <View style={styles.actions}>
            <IconButton icon={Users} label="Find a time" onPress={() => router.push('/find-time')} />
            {on ? <IconButton icon={Plus} label="New event" variant="accent" onPress={() => router.push({ pathname: '/event', params: { day } })} /> : null}
          </View>
        }
      />
      <WeekStrip selected={day} onSelect={setDay} marked={marked} />

      {due.length ? (
        <Animated.View key={`due-${day}`} entering={FadeIn.duration(220)} style={{ gap: 6 }}>
          <SectionLabel>{isToday ? 'Due today' : 'Due'}</SectionLabel>
          <View style={[styles.due, { backgroundColor: colors.surface }]}>
            {due.map(({ todo, note }, i) => (
              <TodoRow
                key={todo.id}
                noteId={note.id}
                todo={todo}
                from={note.title || 'Untitled'}
                people={note.people}
                last={i === due.length - 1}
                onPress={() => router.push({ pathname: '/note/[id]', params: { id: note.id } })}
              />
            ))}
          </View>
        </Animated.View>
      ) : null}

      {!on ? (
        <Connect />
      ) : (
        <Animated.View key={day} entering={FadeIn.duration(220)} style={{ gap: 4 }}>
          {allDay.length ? (
            <View style={styles.allDay}>
              {allDay.map((e) => (
                <PressableScale key={e.id} haptic="tick" onPress={() => router.push({ pathname: '/event', params: { id: e.id } })} style={[styles.allDayChip, { backgroundColor: colors.surface }]}>
                  <View style={[styles.dot, { backgroundColor: e.color ?? colors.borderStrong }]} />
                  <T variant="footnote" weight="500" numberOfLines={1}>
                    {e.title}
                  </T>
                </PressableScale>
              ))}
            </View>
          ) : null}
          {timed.length ? (
            timed.map((e, i) => (
              <Fragment key={e.id}>
                {nowAt === i ? <NowLine /> : null}
                <EventRow e={e} i={i} />
              </Fragment>
            ))
          ) : (
            <View style={styles.empty}>
              <T variant="callout" tone="tertiary">
                {allDay.length ? 'No meetings.' : 'Nothing scheduled.'}
              </T>
            </View>
          )}
          {isToday && timed.length && nowAt === -1 ? <NowLine /> : null}
        </Animated.View>
      )}

      {notes.length ? (
        <View style={{ gap: 10 }}>
          <SectionLabel>{isToday ? 'Notes today' : 'Notes that day'}</SectionLabel>
          {notes.map((n, i) => (
            <Animated.View key={n.id} entering={FadeInDown.duration(320).delay(80 + i * 40)}>
              <NoteCard note={n} />
            </Animated.View>
          ))}
        </View>
      ) : null}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  event: { flexDirection: 'row', alignItems: 'stretch', gap: 12, paddingVertical: 10 },
  time: { width: 62, paddingTop: 2 },
  bar: { width: 3, borderRadius: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  now: { alignSelf: 'center', paddingHorizontal: 8, height: 22, borderRadius: 11, justifyContent: 'center' },
  nowLine: { flexDirection: 'row', alignItems: 'center', marginLeft: 66, marginVertical: 2 },
  nowDot: { width: 8, height: 8, borderRadius: 4 },
  nowRule: { flex: 1, height: 1.5 },
  allDay: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  allDayChip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 12, borderRadius: 15, maxWidth: '100%' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  empty: { paddingVertical: 28, alignItems: 'center' },
  due: { borderRadius: 18, borderCurve: 'continuous', paddingHorizontal: 14 },
  connect: { borderRadius: 22, borderCurve: 'continuous', padding: 20, gap: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  connectIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  sources: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 6 },
});
