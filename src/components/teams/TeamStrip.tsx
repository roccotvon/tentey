import { router } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { TeamAvatar } from '@/components/teams/TeamAvatar';
import { PressableScale, SectionLabel, T } from '@/components/ui';
import { ArrowUpRight, Plus, Users } from '@/components/ui/icons';
import { useAuth } from '@/services/auth';
import { loadTeams, useTeams } from '@/services/social';
import { useSettings } from '@/state/settings';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/** Home's Teams row: one tap into any team, or an invitation to start one. */
export function TeamStrip() {
  const { colors } = useTheme();
  const { user } = useAuth();
  const username = useSettings((s) => s.username);
  const teams = useTeams((s) => s.teams);

  useEffect(() => {
    if (user && username) void loadTeams().catch(() => {});
  }, [user, username]);

  if (!user || !username || !teams.length) {
    return (
      <PressableScale haptic="tick" onPress={() => router.navigate('/teams')} style={[styles.invite, { borderColor: colors.borderStrong }]}>
        <Users size={18} color={colors.text} strokeWidth={1.7} />
        <View style={{ flex: 1 }}>
          <T variant="callout" weight="500">
            Share notes with your team
          </T>
          <T variant="footnote" tone="secondary">
            Make a team, add people by @username, and talk through every meeting together.
          </T>
        </View>
        <ArrowUpRight size={16} color={colors.textTertiary} />
      </PressableScale>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <SectionLabel
        right={
          <PressableScale haptic="tick" onPress={() => router.navigate('/teams')}>
            <T variant="footnote" tone="secondary">
              All teams
            </T>
          </PressableScale>
        }
      >
        Your teams
      </SectionLabel>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }} style={{ marginHorizontal: -space.gutter }}>
        <View style={{ width: space.gutter - 10 }} />
        {teams.map((t) => (
          <PressableScale
            key={t.id}
            haptic="tick"
            onPress={() => router.push({ pathname: '/team/[id]', params: { id: t.id, name: t.name } })}
            style={[styles.team, { backgroundColor: colors.surface }]}
          >
            <TeamAvatar name={t.name} photo={t.photo} size={36} />
            <T variant="footnote" weight="500" numberOfLines={1} style={{ maxWidth: 120 }}>
              {t.name}
            </T>
          </PressableScale>
        ))}
        <PressableScale haptic="tick" onPress={() => router.push('/team/new')} style={[styles.team, styles.add, { borderColor: colors.border }]}>
          <View style={[styles.plus, { backgroundColor: colors.surface2 }]}>
            <Plus size={16} color={colors.text} />
          </View>
          <T variant="footnote" weight="500">
            New team
          </T>
        </PressableScale>
        <View style={{ width: space.gutter - 10 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  invite: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 18, padding: 16 },
  team: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, paddingVertical: 10, paddingLeft: 10, paddingRight: 14 },
  add: { borderWidth: 1, borderStyle: 'dashed' },
  plus: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});
