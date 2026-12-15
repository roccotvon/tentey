import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { AgentMark } from '@/components/teams/AgentMark';
import { Button, PageHeader, PressableScale, Segmented, SheetScreen, T } from '@/components/ui';
import { Wand2 } from '@/components/ui/icons';
import { confirm } from '@/lib/dialog';
import { explain, polishSkill } from '@/services/cloud';
import { GALLERY } from '@/features/skills/gallery.gen';
import { isCore, removeSkill, saveSkill, slugFor, useSkills, type Place } from '@/features/skills/skills';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';

type Where = 'both' | 'chat' | 'notes';
const toPlaces = (w: Where): Place[] => (w === 'both' ? ['chat', 'notes'] : [w]);
const toWhere = (p: Place[]): Where => (p.length === 2 ? 'both' : p[0]);

function readDraft(raw?: string): { name: string; description: string; instructions: string; icon: string; places: Place[] } | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as { name?: unknown; description?: unknown; instructions?: unknown; icon?: unknown; places?: unknown };
    if (typeof d.name !== 'string' || typeof d.instructions !== 'string') return null;
    const places = Array.isArray(d.places) ? (d.places.filter((p) => p === 'chat' || p === 'notes') as Place[]) : [];
    return { name: d.name.slice(0, 40), instructions: d.instructions.slice(0, 4000), description: typeof d.description === 'string' ? d.description.slice(0, 200) : '', icon: typeof d.icon === 'string' ? d.icon : 'sparkles', places };
  } catch {
    return null;
  }
}

/** A one-line description from the instructions when Tentey hasn't written one. */
const firstLine = (text: string) => {
  const s = text.trim().split(/(?<=[.!?])\s|\n/)[0] ?? '';
  return s.length > 140 ? `${s.slice(0, 137).trimEnd()}…` : s;
};

/**
 * Make or change a skill in three questions: what it's called, what it should do, and where people
 * can use it. Built-in skills can only be read; gallery skills can be customized for this team.
 */
export default function SkillScreen() {
  const { id, slug, draft: drafted } = useLocalSearchParams<{ id: string; slug?: string; draft?: string }>();
  // A skill Tentey drafted in your chat: the form starts filled in, for you to check and make.
  const fromTentey = useMemo(() => readDraft(drafted), [drafted]);
  const { colors } = useTheme();
  const skills = useSkills(id);
  const found = slug ? skills.find((s) => s.slug === slug) : undefined;
  const core = Boolean(slug && isCore(slug));
  const [editing, setEditing] = useState(!slug || Boolean(found?.own));
  const start = found ?? fromTentey;
  const [name, setName] = useState(start?.name ?? '');
  const [instructions, setInstructions] = useState(start?.instructions ?? '');
  const [description, setDescription] = useState(start?.description ?? '');
  const [icon, setIcon] = useState(start?.icon ?? 'sparkles');
  const [where, setWhere] = useState<Where>(start?.places?.length ? toWhere(start.places) : 'both');
  const [polishing, setPolishing] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handle = slug ?? slugFor(name);
  const ready = name.trim().length > 0 && instructions.trim().length > 10;

  const polish = async () => {
    if (!ready) return;
    setPolishing(true);
    try {
      const out = await polishSkill(name.trim(), instructions.trim());
      setBefore(instructions);
      setInstructions(out.instructions);
      setDescription(out.description);
      setIcon(out.icon);
    } catch (e) {
      toast(`Couldn’t tidy it: ${explain(e)}`, { tone: 'warn' });
    } finally {
      setPolishing(false);
    }
  };

  const save = async () => {
    if (!id || !ready) return;
    setSaving(true);
    try {
      await saveSkill(id, handle, { name, instructions, description: description.trim() || firstLine(instructions), icon, places: toPlaces(where) }, Boolean(found?.own));
      toast(found?.own ? 'Saved' : `@${handle} is ready. Type it in any chat.`, { tone: 'done' });
      router.back();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t save', { tone: 'warn' });
    } finally {
      setSaving(false);
    }
  };

  const customized = GALLERY.some((g) => g.slug === handle);
  const remove = async () => {
    const ok = await confirm(
      customized ? 'Go back to the original?' : `Remove @${handle}?`,
      customized ? 'This team goes back to the gallery’s version.' : 'It’s removed for everyone in the team. Messages it already wrote stay.',
      customized ? 'Go back' : 'Remove',
      { destructive: !customized },
    );
    if (!ok || !id) return;
    try {
      await removeSkill(id, handle);
      router.back();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t remove it', { tone: 'warn' });
    }
  };

  // Reading a built-in or gallery skill.
  if (found && !editing) {
    return (
      <SheetScreen gap={20}>
        <PageHeader close title={found.name} />
        <View style={styles.head}>
          <AgentMark slug={found.slug} icon={found.icon} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <T variant="headline">@{found.slug}</T>
            <T variant="footnote" tone="secondary">
              {found.description}
            </T>
          </View>
        </View>
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <T variant="footnote" weight="600" tone="tertiary">
            What it does
          </T>
          <T variant="callout">{found.instructions}</T>
        </View>
        <T variant="footnote" tone="tertiary">
          {core ? 'Built into Tentey, so it works the same in every team.' : 'From the open-source gallery. Customize it to make this team’s own version; the rest of Tentey keeps the original.'}
        </T>
        {core ? null : <Button label="Customize for this team" variant="secondary" onPress={() => setEditing(true)} />}
      </SheetScreen>
    );
  }

  return (
    <SheetScreen gap={24}>
      <PageHeader close title={found ? `Edit @${handle}` : 'New skill'} />

      <View style={{ gap: 8 }}>
        <T variant="footnote" tone="secondary" weight="500">
          What’s it called?
        </T>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Weekly update"
          placeholderTextColor={colors.textTertiary}
          maxLength={40}
          autoFocus={!found}
          returnKeyType="next"
          style={[inputType.body, styles.input, { color: colors.text, backgroundColor: colors.surface }]}
        />
        {/* Always there (blank until named), so the form never shifts as you type. */}
        <T variant="caption" tone="tertiary" style={{ opacity: name.trim() ? 1 : 0 }}>
          People call it by typing @{handle}
        </T>
      </View>

      <View style={{ gap: 8 }}>
        <T variant="footnote" tone="secondary" weight="500">
          What should it do?
        </T>
        <TextInput
          value={instructions}
          onChangeText={(t) => {
            setInstructions(t);
            setBefore(null);
          }}
          placeholder="Like you’d tell a new teammate. Every Friday, write a short update for the team from the week’s chat and notes: wins, what slipped, and what’s next."
          placeholderTextColor={colors.textTertiary}
          multiline
          maxLength={4000}
          textAlignVertical="top"
          style={[inputType.body, styles.input, styles.area, { color: colors.text, backgroundColor: colors.surface }]}
        />
        <View style={styles.tools}>
          <PressableScale haptic="tick" disabled={!ready || polishing} onPress={() => void polish()} style={[styles.chip, { backgroundColor: colors.surface, opacity: ready ? 1 : 0.5 }]} accessibilityLabel="Make it clearer">
            <Wand2 size={15} color={colors.text} strokeWidth={1.8} />
            <T variant="footnote" weight="600">
              {polishing ? 'Tidying…' : 'Make it clearer'}
            </T>
          </PressableScale>
          {before !== null ? (
            <Animated.View entering={FadeIn.duration(180)}>
              <PressableScale haptic="tick" onPress={() => (setInstructions(before), setBefore(null))} hitSlop={8} accessibilityLabel="Undo">
                <T variant="footnote" weight="600" tone="secondary">
                  Undo
                </T>
              </PressableScale>
            </Animated.View>
          ) : null}
        </View>
      </View>

      <View style={{ gap: 8 }}>
        <T variant="footnote" tone="secondary" weight="500">
          Where can people use it?
        </T>
        <Segmented
          options={[
            { value: 'both', label: 'Chat and notes' },
            { value: 'chat', label: 'Chat' },
            { value: 'notes', label: 'Notes' },
          ]}
          value={where}
          onChange={setWhere}
          accessibilityLabel="Where people can use it"
        />
      </View>

      <View style={{ gap: 12 }}>
        <Button label={found?.own ? 'Save' : 'Make skill'} loading={saving} disabled={!ready || saving} onPress={() => void save()} />
        {found?.own ? <Button label={customized ? 'Go back to the original' : 'Remove skill'} variant="ghost" onPress={() => void remove()} /> : null}
      </View>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  card: { borderRadius: 18, padding: 16, gap: 8 },
  input: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  area: { minHeight: 150 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, alignSelf: 'flex-start' },
});
