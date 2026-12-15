import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Conversation } from '@/components/teams/Conversation';
import { IconButton, T } from '@/components/ui';
import { ChevronLeft, Pin, PinOff } from '@/components/ui/icons';
import { useTeams, useThread } from '@/services/social';
import { toast } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/** One message and the conversation under it: where a pinned decision or note gets discussed. */
export default function MessageThread() {
  const { id, msg } = useLocalSearchParams<{ id: string; msg: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { messages, loading, pin, reactions, react } = useThread(id);
  const team = useTeams((s) => s.teams.find((t) => t.id === id));
  const parent = messages.find((m) => m.id === msg);
  const items = useMemo(() => (parent ? [parent, ...messages.filter((m) => m.reply_to === msg)] : []), [messages, parent, msg]);
  const pinned = Boolean(parent?.pinned_at);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.top, { paddingTop: insets.top + 6, borderBottomColor: colors.border }]}>
        <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
        <View style={{ flex: 1 }}>
          <T variant="serifSmall" numberOfLines={1} align="center">
            {pinned ? 'Pinned' : 'Replies'}
          </T>
          <T variant="caption" tone="tertiary" align="center" numberOfLines={1}>
            {team?.name ?? 'Team'}
          </T>
        </View>
        <IconButton
          icon={pinned ? PinOff : Pin}
          label={pinned ? 'Unpin' : 'Pin to the top'}
          disabled={!parent}
          onPress={() => parent && void pin(parent.id, !pinned).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Couldn’t do that', { tone: 'warn' }))}
        />
      </View>
      {id && msg ? (
        <Conversation
          teamId={id}
          items={items}
          replyTo={msg}
          loading={loading}
          onPin={pin}
        reactions={reactions}
        onReact={react}
          empty={
            <T variant="footnote" tone="secondary" align="center" style={{ marginTop: 40 }}>
              {loading ? '' : 'This message was deleted.'}
            </T>
          }
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space.gutter, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
