import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Rich } from '@/components/notes/Rich';
import { AgentMark } from '@/components/teams/AgentMark';
import { Button, Group, Loader, PageHeader, PressableScale, SheetScreen, T } from '@/components/ui';
import { CalendarPlus, Check, ChevronRight, Square } from '@/components/ui/icons';
import { block } from '@/domain/blocks';
import { GALLERY } from '@/features/skills/gallery.gen';
import { track } from '@/lib/analytics';
import { addEvent, lastPlacement } from '@/services/calendar';
import { explain, runSkillOnNote, type SkillResult } from '@/services/cloud';
import { useNotes } from '@/state/notes';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

const ON_NOTES = GALLERY.filter((s) => s.places.includes('notes'));

/**
 * Use a skill on a note: pick one, read what it wrote, and add it to the note in one tap (and put
 * any meeting it set up on your calendar).
 */
export default function SkillRun() {
  const { note: noteId } = useLocalSearchParams<{ note: string }>();
  const { colors } = useTheme();
  const note = useNotes((s) => s.notes.find((n) => n.id === noteId));
  const [running, setRunning] = useState<string | null>(null);
  const [result, setResult] = useState<SkillResult | null>(null);
  const [eventAdded, setEventAdded] = useState<string | null>(null);

  const run = async (slug: string) => {
    if (!note) return;
    setRunning(slug);
    setResult(null);
    try {
      const out = await runSkillOnNote(slug, {
        title: note.title,
        summary: note.summary,
        people: note.people ?? [],
        blocks: note.blocks.map((b) => ({ type: b.type === 'h' ? 'heading' : b.type, text: b.text, done: b.done, due: b.due })),
      });
      setResult(out);
      track('skill_used_on_note', { skill: slug });
    } catch (e) {
      toast(`Couldn’t do that: ${explain(e)}`, { tone: 'warn' });
    } finally {
      setRunning(null);
    }
  };

  const addToNote = () => {
    if (!note || !result) return;
    const lines = [block('h', result.title), ...result.blocks.map((b) => block(b.type, b.text))];
    useNotes.getState().setBlocks(note.id, [...note.blocks, ...lines]);
    toast(`Added to ${note.title || 'the note'}`, { tone: 'done' });
    router.back();
  };

  const addToCalendar = async () => {
    if (!result?.event) return;
    try {
      const e = result.event;
      const id = await addEvent({ title: e.title, start: new Date(e.start), end: new Date(e.end), location: e.location });
      if (!id) {
        toast('Connect a calendar first', { tone: 'warn' });
        return;
      }
      setEventAdded(lastPlacement()?.calendar ?? 'your calendar');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t add it', { tone: 'warn' });
    }
  };

  if (result) {
    const e = result.event;
    return (
      <SheetScreen gap={20}>
        <PageHeader close title={result.skill.name} />
        <Animated.View entering={FadeIn.duration(220)} style={[styles.card, { backgroundColor: colors.surface }]}>
          <T variant="headline">{result.title}</T>
          {result.blocks.map((b, i) =>
            b.type === 'h' ? (
              <T key={i} variant="subhead" weight="600" style={{ marginTop: 6 }}>
                {b.text}
              </T>
            ) : (
              <View key={i} style={styles.line}>
                {b.type === 'todo' ? <Square size={15} color={colors.textSecondary} strokeWidth={1.8} style={{ marginTop: 3 }} /> : b.type === 'li' ? <T tone="secondary">•</T> : null}
                <Rich text={b.text} variant="callout" style={{ flex: 1 }} />
              </View>
            ),
          )}
        </Animated.View>
        {e ? (
          <Animated.View entering={FadeIn.duration(220).delay(80)} style={[styles.event, { borderColor: colors.border }]}>
            <CalendarPlus size={18} color={colors.text} strokeWidth={1.8} />
            <View style={{ flex: 1 }}>
              <T variant="subhead" weight="600" numberOfLines={1}>
                {e.title}
              </T>
              <T variant="caption" tone="secondary">
                {new Date(e.start).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </T>
            </View>
            {eventAdded ? (
              <View style={styles.added}>
                <Check size={14} color={colors.text} strokeWidth={2.2} />
                <T variant="footnote" weight="600">
                  On {eventAdded}
                </T>
              </View>
            ) : (
              <PressableScale haptic="tick" onPress={() => void addToCalendar()} hitSlop={8} accessibilityLabel={`Add ${e.title} to my calendar`}>
                <T variant="footnote" weight="600">
                  Add
                </T>
              </PressableScale>
            )}
          </Animated.View>
        ) : null}
        <View style={{ gap: 10 }}>
          <Button label="Add to note" onPress={addToNote} />
          <Button label="Try another skill" variant="ghost" onPress={() => setResult(null)} />
        </View>
      </SheetScreen>
    );
  }

  return (
    <SheetScreen gap={20}>
      <PageHeader close title="Use a skill" />
      <T variant="callout" tone="secondary">
        It reads this note and writes what you ask for. You see it first, then add it to the note.
      </T>
      <Group index={1}>
        {ON_NOTES.map((s, i) => (
          <PressableScale
            key={s.slug}
            scaleTo={0.99}
            disabled={Boolean(running)}
            onPress={() => void run(s.slug)}
            accessibilityLabel={`${s.name}: ${s.description}`}
            style={[styles.row, i < ON_NOTES.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }, running && running !== s.slug && { opacity: 0.4 }]}
          >
            <AgentMark slug={s.slug} icon={s.icon} size={34} live={running === s.slug} />
            <View style={{ flex: 1, gap: 1 }}>
              <T variant="body" weight="600">
                {s.name}
              </T>
              <T variant="footnote" tone="secondary" numberOfLines={2}>
                {s.description}
              </T>
            </View>
            {running === s.slug ? <Loader color={colors.text} size={5} /> : <ChevronRight size={16} color={colors.textTertiary} strokeWidth={1.8} />}
          </PressableScale>
        ))}
      </Group>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  card: { borderRadius: 18, padding: 16, gap: 8 },
  line: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  event: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  added: { flexDirection: 'row', alignItems: 'center', gap: 5 },
});
