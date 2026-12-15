import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TentMark } from '@/components/brand/TentMark';
import { RecordCard } from '@/components/listen/RecordCard';
import { AfterMeeting } from '@/components/notes/AfterMeeting';
import { NoteCard, timeOf } from '@/components/notes/NoteCard';
import { PlanRow } from '@/components/notes/PlanRow';
import { Rise } from '@/components/notes/Rise';
import { TodoRow } from '@/components/notes/TodoRow';
import { TeamStrip } from '@/components/teams/TeamStrip';
import { Button, IconButton, PressableScale, SectionLabel, T, TabScreen } from '@/components/ui';
import { ArrowUpRight, CalendarDays, Settings2 } from '@/components/ui/icons';
import { noteTodos } from '@/domain/blocks';
import type { CalEvent } from '@/domain/types';
import { recapDay, sendQuestion } from '@/features/ask/ask';
import { record, useListener } from '@/features/listen/listener';
import { addDays, todayKey } from '@/lib/time';
import { useCalendarsOn, useDayEvents } from '@/services/calendar';
import { loadMailAccounts, useMail } from '@/services/mail';
import { explain } from '@/services/cloud';
import { notesOn, useNotes } from '@/state/notes';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { layout, radius, space } from '@/theme/tokens';

const ASKS = ['What did I miss today?', 'What are my action items?', 'Prep me for my next meeting'];

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function until(t: number): string {
  const m = Math.round((t - Date.now()) / 60_000);
  if (m <= 0) return 'Now';
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `in ${h} hr${m % 60 ? ` ${m % 60} min` : ''}` : 'Tomorrow';
}

/** The meeting on now, or the next one today or tomorrow. */
function useNextMeeting(): CalEvent | null {
  const today = useDayEvents(todayKey());
  const tomorrow = useDayEvents(addDays(todayKey(), 1));
  return useMemo(() => {
    const now = Date.now();
    return [...today, ...tomorrow].filter((e) => !e.allDay && e.end > now).sort((a, b) => a.start - b.start)[0] ?? null;
  }, [today, tomorrow]);
}

function Card({ children, padded = true }: { children: React.ReactNode; padded?: boolean }) {
  const { colors } = useTheme();
  return <View style={[styles.card, { backgroundColor: colors.surface }, padded && { paddingHorizontal: 16 }]}>{children}</View>;
}

export default function Home() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const name = useSettings((s) => s.name);
  const calendarsOn = useCalendarsOn();
  const mailOn = useMail((m) => Boolean(m.accounts.google || m.accounts.microsoft));
  const mailLoaded = useMail((m) => m.loaded);
  useEffect(() => {
    void loadMailAccounts().catch(() => {});
  }, []);
  const recording = useListener((s) => s.phase !== 'off');
  const notes = useNotes((s) => s.notes);
  const recap = useNotes((s) => s.recaps[todayKey()]);
  const next = useNextMeeting();
  const [writing, setWriting] = useState(false);

  const recent = useMemo(() => [...notes].sort((a, b) => b.startedAt - a.startedAt).slice(0, 3), [notes]);
  const todayNotes = useMemo(() => notesOn(notes, todayKey()).filter((n) => n.status === 'ready'), [notes]);
  const weekAgo = Date.now() - 14 * 86_400_000;
  const todos = useMemo(
    () =>
      notes
        .filter((n) => n.startedAt > weekAgo)
        .flatMap((n) => noteTodos(n).map((t) => ({ note: n, t })))
        .filter((x) => !x.t.done)
        .sort((a, b) => (a.t.due ?? '9999').localeCompare(b.t.due ?? '9999') || b.note.startedAt - a.note.startedAt)
        .slice(0, 6),
    [notes, weekAgo],
  );
  const plans = useMemo(
    () =>
      notes
        .flatMap((n) => (n.plans ?? []).map((p) => ({ note: n, p })))
        .filter((x) => !x.p.eventId && x.p.start >= todayKey())
        .slice(0, 4),
    [notes],
  );

  const ask = (q: string) => {
    void sendQuestion(q);
    router.navigate('/ask');
  };

  const writeRecap = async () => {
    setWriting(true);
    try {
      await recapDay(todayKey());
    } catch (e) {
      toast(explain(e), { tone: 'warn' });
    } finally {
      setWriting(false);
    }
  };

  // Sections fade up a beat apart, in the order they appear.
  let n = 0;
  const step = () => n++;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <TabScreen gap={20} stagger={false} contentStyle={{ paddingTop: insets.top + 4, paddingBottom: insets.bottom + layout.tabBarHeight + 36 }}>
        <View style={styles.header}>
          <View style={styles.brand}>
            <TentMark size={24} />
            <T variant="title3" style={{ letterSpacing: -0.5 }}>
              Tentey
            </T>
          </View>
          <IconButton icon={Settings2} label="Settings" variant="plain" onPress={() => router.push('/settings')} />
        </View>

        <Rise i={step()}>
          <RecordCard />
        </Rise>
        <AfterMeeting />

        <Rise i={step()} style={{ gap: 12 }}>
          <View style={{ gap: 2 }}>
            <T variant="overline" tone="tertiary">
              {new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
            </T>
            <T variant="serif">{name ? `${greeting()}, ${name}` : greeting()}</T>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: space.gutter }} style={{ marginHorizontal: -space.gutter }}>
            {ASKS.map((q) => (
              <PressableScale key={q} haptic="tick" onPress={() => ask(q)} style={[styles.ask, { borderColor: colors.borderStrong }]}>
                <T variant="subhead">{q}</T>
              </PressableScale>
            ))}
          </ScrollView>
        </Rise>

        {next ? (
          <Rise i={step()} style={{ gap: 10 }}>
            <SectionLabel>{next.start <= Date.now() ? 'Happening now' : 'Up next'}</SectionLabel>
            <Card>
              <View style={styles.next}>
                <View style={{ flex: 1, gap: 3 }}>
                  <T variant="headline" numberOfLines={2}>
                    {next.title}
                  </T>
                  <T variant="footnote" tone="secondary">
                    {timeOf(next.start)} – {timeOf(next.end)}  ·  {until(next.start)}
                    {next.location ? `  ·  ${next.location}` : ''}
                  </T>
                </View>
                {!recording ? <Button label="Record" size="sm" onPress={() => void record('note')} /> : null}
              </View>
            </Card>
          </Rise>
        ) : !calendarsOn || (mailLoaded && !mailOn) ? (
          <Rise i={step()}>
            <PressableScale haptic="tick" onPress={() => router.push('/connections')} style={[styles.connect, { borderColor: colors.borderStrong }]}>
              <CalendarDays size={18} color={colors.text} strokeWidth={1.7} />
              <T variant="callout" weight="500" style={{ flex: 1 }}>
                {calendarsOn ? 'Connect your email' : mailOn ? 'Connect your calendar' : 'Connect calendar and email'}
              </T>
              <ArrowUpRight size={16} color={colors.textTertiary} />
            </PressableScale>
          </Rise>
        ) : null}

        <TeamStrip />

        {recent.length ? (
          <Rise i={step()} style={{ gap: 10 }}>
            <SectionLabel
              right={
                <PressableScale haptic="tick" onPress={() => router.navigate('/notes')}>
                  <T variant="footnote" tone="secondary">
                    All notes
                  </T>
                </PressableScale>
              }
            >
              Recent notes
            </SectionLabel>
            <View style={{ gap: 10 }}>
              {recent.map((note) => (
                <NoteCard key={note.id} note={note} />
              ))}
            </View>
          </Rise>
        ) : (
          <Rise i={step()} style={[styles.empty, { borderColor: colors.border }]}>
            <T variant="headline">Your notes will appear here</T>
            <T variant="footnote" tone="secondary">
              Tap Record and talk, or switch on Listen all day before your next meeting. You can also write a note from the Notes tab.
            </T>
          </Rise>
        )}

        {todos.length ? (
          <Rise i={step()} style={{ gap: 10 }}>
            <SectionLabel>Action items</SectionLabel>
            <Card>
              {todos.map(({ note, t }, i) => (
                <TodoRow key={t.id} noteId={note.id} todo={t} from={note.title} people={note.people} last={i === todos.length - 1} />
              ))}
            </Card>
          </Rise>
        ) : null}

        {plans.length ? (
          <Rise i={step()} style={{ gap: 10 }}>
            <SectionLabel>Add to your calendar</SectionLabel>
            <Card>
              {plans.map(({ note, p }, i) => (
                <PlanRow key={p.id} noteId={note.id} plan={p} last={i === plans.length - 1} />
              ))}
            </Card>
          </Rise>
        ) : null}

        {todayNotes.length >= 2 ? (
          <Rise i={step()} style={{ gap: 10 }}>
            <SectionLabel>Today’s recap</SectionLabel>
            <Card>
              <View style={{ paddingVertical: 16, gap: 10 }}>
                {recap ? (
                  <>
                    <T variant="headline">{recap.headline}</T>
                    {recap.bullets.map((b, i) => (
                      <View key={i} style={styles.bullet}>
                        <View style={[styles.dot, { backgroundColor: colors.textTertiary }]} />
                        <T variant="callout" style={{ flex: 1 }}>
                          {b}
                        </T>
                      </View>
                    ))}
                  </>
                ) : (
                  <T variant="callout" tone="secondary">
                    {todayNotes.length} notes today. Get the whole day in a few lines.
                  </T>
                )}
                <Button label={recap ? 'Rewrite recap' : 'Write today’s recap'} size="sm" variant="secondary" loading={writing} onPress={writeRecap} style={{ alignSelf: 'flex-start' }} />
              </View>
            </Card>
          </Rise>
        ) : null}
      </TabScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  ask: { height: 38, paddingHorizontal: 15, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center' },
  card: { borderRadius: radius.lg, borderCurve: 'continuous' },
  next: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 16 },
  connect: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed' },
  empty: { padding: 18, gap: 4, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  bullet: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 9 },
});
