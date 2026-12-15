import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { shareInvite } from '@/components/teams/invite';
import { Monogram } from '@/components/teams/Monogram';
import { Button, PageHeader, PressableScale, SheetScreen, T } from '@/components/ui';
import { Check, Plus, X } from '@/components/ui/icons';
import { createTeam, findPeople, type Profile } from '@/services/social';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { type as typeScale } from '@/theme/tokens';

/** Name a team and add people by @username. */
export default function NewTeam() {
  const { colors } = useTheme();
  const me = useSettings((s) => s.username);
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Profile[]>([]);
  const [picked, setPicked] = useState<Profile[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => void findPeople(query).then((p) => setFound(p.filter((x) => x.username !== me))).catch(() => setFound([])), 250);
    return () => clearTimeout(t);
  }, [query, me]);

  const toggle = (p: Profile) => setPicked((cur) => (cur.some((x) => x.id === p.id) ? cur.filter((x) => x.id !== p.id) : [...cur, p]));

  const create = async () => {
    setSaving(true);
    try {
      const team = await createTeam(name, picked);
      router.replace({ pathname: '/team/[id]', params: { id: team.id, name: team.name } });
      // Nobody added by username: go straight to sharing the invite link.
      if (!picked.length) setTimeout(() => void shareInvite(team.id, team.name), 450);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t make the team', { tone: 'warn' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetScreen gap={22}>
      <PageHeader close title="New team" />
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Team name, like “Project Atlas”"
        placeholderTextColor={colors.textTertiary}
        maxLength={60}
        style={[typeScale.body, styles.input, { color: colors.text, backgroundColor: colors.surface }]}
      />
      {picked.length ? (
        <View style={styles.picked}>
          {picked.map((p) => (
            <PressableScale key={p.id} haptic="tick" onPress={() => toggle(p)} style={[styles.tag, { backgroundColor: colors.surface2 }]}>
              <T variant="subhead">@{p.username}</T>
              <X size={13} color={colors.textSecondary} />
            </PressableScale>
          ))}
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        <T variant="footnote" tone="secondary" weight="500">
          Add people now, or share an invite link next
        </T>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search by @username"
          placeholderTextColor={colors.textTertiary}
          autoCapitalize="none"
          autoCorrect={false}
          style={[typeScale.body, styles.input, { color: colors.text, backgroundColor: colors.surface }]}
        />
        {found.map((p) => {
          const on = picked.some((x) => x.id === p.id);
          return (
            <PressableScale key={p.id} haptic="tick" onPress={() => toggle(p)} style={styles.person}>
              <Monogram text={p.name || p.username} size={36} />
              <View style={{ flex: 1 }}>
                <T variant="callout" weight="500">
                  {p.name || p.username}
                </T>
                <T variant="caption" tone="tertiary">
                  @{p.username}
                </T>
              </View>
              {on ? <Check size={18} color={colors.text} strokeWidth={2.4} /> : <Plus size={18} color={colors.textTertiary} />}
            </PressableScale>
          );
        })}
        {query.length >= 2 && !found.length ? (
          <T variant="footnote" tone="tertiary">
            No one with that username yet.
          </T>
        ) : null}
      </View>
      <Button label={picked.length ? `Create with ${picked.length} ${picked.length === 1 ? 'person' : 'people'}` : 'Create and get invite link'} loading={saving} disabled={!name.trim()} onPress={create} />
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  input: { height: 52, borderRadius: 14, paddingHorizontal: 16 },
  picked: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 16 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
});
