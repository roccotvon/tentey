import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Conversation } from '@/components/teams/Conversation';
import { PersonAvatar } from '@/components/teams/PersonAvatar';
import { RequestBar } from '@/components/teams/RequestBar';
import { IconButton, T } from '@/components/ui';
import { CalendarClock, ChevronLeft } from '@/components/ui/icons';
import { dmPartners, loadTeams, seen, useTeams, useThread } from '@/services/social';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/**
 * A direct message: you and one other person, like a text thread. Tentey is in it too: tap the
 * tent or type @tentey (or any skill) and it answers for both of you.
 */
export default function DirectMessage() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const them = dmPartners((s) => s.byTeam[id]);
  const loaded = useTeams((s) => s.loaded);
  const team = useTeams((s) => s.teams.find((t) => t.id === id));
  const { messages, loading, pin, reactions, react } = useThread(id, { channel: null });
  const title = them?.name || (them ? `@${them.username}` : (name ?? 'Message'));

  useEffect(() => {
    if (!loaded) void loadTeams().catch(() => {});
  }, [loaded]);
  // Opening it (and every new message while it's open) marks it read.
  const newest = messages.at(-1)?.created_at;
  useEffect(() => {
    seen.getState().mark(id, newest);
  }, [id, newest]);

  const { main, replyCounts } = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of messages) if (m.reply_to) counts[m.reply_to] = (counts[m.reply_to] ?? 0) + 1;
    return { main: messages.filter((m) => !m.reply_to), replyCounts: counts };
  }, [messages]);

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[styles.top, { paddingTop: insets.top + 6, borderBottomColor: colors.border }]}>
        <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
        <View style={styles.who}>
          <PersonAvatar person={them} name={title.replace('@', '')} size={34} />
          <View style={{ flexShrink: 1 }}>
            <T variant="headline" numberOfLines={1}>
              {title}
            </T>
            {them ? (
              <T variant="caption" tone="tertiary" numberOfLines={1}>
                @{them.username}
              </T>
            ) : null}
          </View>
        </View>
        {them ? (
          <IconButton icon={CalendarClock} label={`Find a time with ${title}`} onPress={() => router.push({ pathname: '/find-time', params: { u: them.username } })} />
        ) : (
          <View style={{ width: 40 }} />
        )}
      </View>
      <Conversation
        teamId={id}
        channelId={null}
        channelName={them?.name?.split(' ')[0] || (them ? `@${them.username}` : 'them')}
        items={main}
        replyCounts={replyCounts}
        loading={loading}
        onPin={pin}
        reactions={reactions}
        onReact={react}
        direct
        footer={team?.pending ? <RequestBar team={team} /> : undefined}
        empty={
          <View style={styles.empty}>
            <PersonAvatar person={them} name={title.replace('@', '')} size={64} />
            <T variant="headline">{title}</T>
            <T variant="footnote" tone="secondary" align="center" style={{ maxWidth: 260 }}>
              Say hi. Tentey is here too: type @tentey to ask it anything, set up a time, or write something up for you both.
            </T>
          </View>
        }
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space.gutter, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingBottom: 40 },
});
