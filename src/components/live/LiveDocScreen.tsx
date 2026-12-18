import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LiveBar } from '@/components/live/LiveBar';
import { LivePageEditor } from '@/components/live/LivePage';
import { LiveSheetEditor } from '@/components/live/LiveSheet';
import { IconButton, Loader, T } from '@/components/ui';
import { ChevronLeft, Users } from '@/components/ui/icons';
import { useLiveDoc } from '@/services/liveDocs';
import { useTeams } from '@/services/social';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/** A team's live page or sheet, edited together with everyone in the team. */
export function LiveDocScreen({ id }: { id: string }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const live = useLiveDoc(id);
  const team = useTeams((s) => s.teams.find((t) => t.id === live.teamId));
  const content = live.content;

  const header = (
    <View style={{ gap: 10 }}>
      <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} style={{ marginLeft: -2 }} />
      <LiveBar status={live.status} team={team?.kind === 'dm' ? undefined : team?.name} peers={live.peers} />
      {live.problem && content ? (
        <T variant="footnote" tone="secondary">
          {live.problem}
        </T>
      ) : null}
    </View>
  );

  if (!content) {
    const gone = live.status === 'gone';
    const off = live.status === 'offline';
    const notYet = live.status === 'error';
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 6, paddingHorizontal: space.gutter + 2 }}>
        <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} style={{ marginLeft: -2 }} />
        <View style={styles.empty}>
          {gone || off || notYet ? (
            <>
              <View style={[styles.tile, { backgroundColor: colors.surface }]}>
                <Users size={20} color={colors.text} strokeWidth={1.75} />
              </View>
              <T variant="headline" align="center">
                {gone ? 'This doc isn’t shared with you any more' : notYet ? 'Live docs aren’t on yet' : 'Can’t reach Tentey'}
              </T>
              <T variant="callout" tone="secondary" align="center">
                {gone ? 'You left the team, or it was deleted.' : live.problem || 'It opens once you’re back online.'}
              </T>
            </>
          ) : (
            <Loader color={colors.text} />
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top + 6 }}>
      {content.kind === 'page' ? <LivePageEditor live={live} page={content} header={header} /> : <LiveSheetEditor live={live} sheet={content} header={header} />}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingBottom: 80 },
  tile: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
});
