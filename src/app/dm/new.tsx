import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Monogram } from '@/components/teams/Monogram';
import { PageHeader, PressableScale, SheetScreen, T } from '@/components/ui';
import { AtSign } from '@/components/ui/icons';
import { findPeople, startDm, type Profile } from '@/services/social';
import { useSettings } from '@/state/settings';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';

/** New message: find someone by @username and open your chat with them. */
export default function NewMessage() {
  const { colors } = useTheme();
  const me = useSettings((s) => s.username);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Profile[]>([]);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => void findPeople(query).then((p) => setFound(p.filter((x) => x.username !== me))).catch(() => setFound([])), 250);
    return () => clearTimeout(t);
  }, [query, me]);

  const open = async (p: Profile) => {
    setOpening(p.id);
    try {
      const id = await startDm(p);
      router.replace({ pathname: '/dm/[id]', params: { id, name: p.name || `@${p.username}` } });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t open the chat', { tone: 'warn' });
      setOpening(null);
    }
  };

  return (
    <SheetScreen gap={18}>
      <PageHeader close title="New message" />
      <View style={[styles.field, { backgroundColor: colors.surface }]}>
        <AtSign size={17} color={colors.textTertiary} strokeWidth={1.8} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="username"
          placeholderTextColor={colors.textTertiary}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          style={[inputType.body, styles.input, { color: colors.text }]}
        />
      </View>
      {found.length ? (
        <View style={{ gap: 2 }}>
          {found.map((p, i) => (
            <Animated.View key={p.id} entering={FadeIn.duration(160).delay(i * 20)}>
              <PressableScale scaleTo={0.99} disabled={Boolean(opening)} onPress={() => void open(p)} style={[styles.row, opening && opening !== p.id && { opacity: 0.4 }]}>
                <Monogram text={p.name || p.username} size={42} />
                <View style={{ flex: 1 }}>
                  <T variant="body" weight="600" numberOfLines={1}>
                    {p.name || `@${p.username}`}
                  </T>
                  <T variant="footnote" tone="tertiary">
                    @{p.username}
                  </T>
                </View>
              </PressableScale>
            </Animated.View>
          ))}
        </View>
      ) : (
        <T variant="footnote" tone="tertiary" style={styles.hint}>
          {query.trim().length >= 2 ? 'No one by that username yet.' : 'Type their @username. Tentey joins every chat, so you can ask it things together.'}
        </T>
      )}
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  // One height for every @username box (as on Add people), text centred beside the @.
  field: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 52, borderRadius: 14, paddingHorizontal: 16 },
  input: { flex: 1, height: '100%', paddingVertical: 0 },
  hint: { paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
});
