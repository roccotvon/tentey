import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { AgentMark } from '@/components/teams/AgentMark';
import { Button, Group, PageHeader, PressableScale, SheetScreen, T } from '@/components/ui';
import { ChevronRight, Plus } from '@/components/ui/icons';
import { isCore, useSkills, type Skill } from '@/features/skills/skills';
import { useTheme } from '@/theme/ThemeProvider';

const where = (s: Skill) => (s.places.length === 2 ? 'Chat and notes' : s.places[0] === 'chat' ? 'Chat' : 'Notes');

/**
 * A team's agents: every skill they can call with @name in chat or use on a note. The gallery ones
 * are there from the start; "New skill" makes their own in three questions.
 */
export default function TeamSkills() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const skills = useSkills(id);
  const own = skills.filter((s) => s.own);
  const rest = skills.filter((s) => !s.own);
  const open = (s?: Skill) => router.push({ pathname: '/team/skill', params: { id, ...(s ? { slug: s.slug } : {}) } });

  const list = (items: Skill[]) =>
    items.map((s, i) => (
      <PressableScale
        key={s.slug}
        scaleTo={0.99}
        onPress={() => open(s)}
        accessibilityLabel={`${s.name}: ${s.description}`}
        style={[styles.row, i < items.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}
      >
        <AgentMark slug={s.slug} icon={s.icon} size={34} />
        <View style={{ flex: 1, gap: 1 }}>
          <T variant="body" weight="600" numberOfLines={1}>
            {s.name}
            <T variant="footnote" tone="tertiary">
              {'  '}@{s.slug}
            </T>
          </T>
          <T variant="footnote" tone="secondary" numberOfLines={2}>
            {s.description}
          </T>
          <T variant="caption" tone="tertiary">
            {isCore(s.slug) ? 'Built in' : s.own ? `Made for this team · ${where(s)}` : where(s)}
          </T>
        </View>
        <ChevronRight size={16} color={colors.textTertiary} strokeWidth={1.8} />
      </PressableScale>
    ));

  return (
    <SheetScreen gap={22}>
      <PageHeader close title="Skills" />
      <T variant="callout" tone="secondary">
        Type <T variant="callout" weight="600">@</T> in a chat to call one, or use one on a note. They read what’s in the chat and the notes shared there, and can hand work to each other.
      </T>
      <Button label="New skill" variant="secondary" icon={<Plus size={18} color={colors.text} strokeWidth={2} />} onPress={() => open()} />
      {own.length ? (
        <Group title="Made for this team" index={1}>
          {list(own)}
        </Group>
      ) : null}
      <Group title="Every team has these" footer="Anyone can add a skill for every Tentey team: they’re open source, in the skills folder on GitHub." index={2}>
        {list(rest)}
      </Group>
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
});
