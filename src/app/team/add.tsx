import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Monogram } from '@/components/teams/Monogram';
import { PageHeader, PressableScale, SheetScreen, T, TextField } from '@/components/ui';
import { AtSign, Plus } from '@/components/ui/icons';
import { addMembers, findPeople, type Profile } from '@/services/social';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Add someone to a team by @username (team owners only; the server checks). */
export default function AddPeople() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const me = useSettings((s) => s.username);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Profile[]>([]);

  useEffect(() => {
    const t = setTimeout(() => void findPeople(query).then((p) => setFound(p.filter((x) => x.username !== me))).catch(() => setFound([])), 250);
    return () => clearTimeout(t);
  }, [query, me]);

  const add = async (p: Profile) => {
    if (!id) return;
    try {
      await addMembers(id, [p]);
      toast(`Added @${p.username}`);
      router.back();
    } catch {
      toast('Only the team’s owner can add people', { tone: 'warn' });
    }
  };

  return (
    <SheetScreen gap={18}>
      <PageHeader close title="Add people" />
      <TextField autoFocus value={query} onChangeText={setQuery} placeholder="username" autoCapitalize="none" autoCorrect={false} left={<AtSign size={17} color={colors.textTertiary} strokeWidth={1.8} />} />
      {found.map((p) => (
        <PressableScale key={p.id} haptic="tick" onPress={() => void add(p)} style={styles.person}>
          <Monogram text={p.name || p.username} size={36} />
          <View style={{ flex: 1 }}>
            <T variant="callout" weight="500">
              {p.name || p.username}
            </T>
            <T variant="caption" tone="tertiary">
              @{p.username}
            </T>
          </View>
          <Plus size={18} color={colors.textTertiary} />
        </PressableScale>
      ))}
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
});
