import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Conversation } from '@/components/teams/Conversation';
import { shareInvite } from '@/components/teams/invite';
import { Button, IconButton, PressableScale, T } from '@/components/ui';
import { ChevronLeft, Pin, Settings2 } from '@/components/ui/icons';
import { useTeams, useThread } from '@/services/social';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/** A team's chat: messages, shared notes and agents, live, with pinned messages along the top. */
export default function TeamThread() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { messages, loading, pin, reactions, react } = useThread(id);
  const team = useTeams((s) => s.teams.find((t) => t.id === id));

  const { main, replyCounts, pinned } = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of messages) if (m.reply_to) counts[m.reply_to] = (counts[m.reply_to] ?? 0) + 1;
    const top = messages.filter((m) => !m.reply_to);
    return { main: top, replyCounts: counts, pinned: top.filter((m) => m.pinned_at).sort((a, b) => Date.parse(b.pinned_at!) - Date.parse(a.pinned_at!)) };
  }, [messages]);

  const settings = () => router.push({ pathname: '/team/settings', params: { id } });
  const title = team?.name ?? name ?? 'Team';

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.top, { paddingTop: insets.top + 6, borderBottomColor: colors.border }]}>
        <View style={styles.bar}>
          <IconButton icon={ChevronLeft} label="Back" onPress={() => router.back()} />
          <PressableScale onPress={settings} accessibilityLabel="Team settings" style={{ flex: 1 }}>
            <T variant="serifSmall" numberOfLines={1} align="center">
              {title}
            </T>
            <T variant="caption" tone="tertiary" align="center">
              Team settings
            </T>
          </PressableScale>
          <IconButton icon={Settings2} label="Team settings" onPress={settings} />
        </View>
        {pinned.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pins}>
            {pinned.map((m) => (
              <PressableScale
                key={m.id}
                haptic="tick"
                onPress={() => router.push({ pathname: '/team/thread', params: { id, msg: m.id } })}
                style={[styles.pin, { backgroundColor: colors.surface }]}
                accessibilityLabel={`Pinned: ${m.note?.title || m.body}`}
              >
                <Pin size={13} color={colors.text} strokeWidth={2} />
                <T variant="footnote" weight="600" numberOfLines={1} style={{ maxWidth: 190 }}>
                  {m.note?.title || m.body.replace(/\*\*/g, '')}
                </T>
                {replyCounts[m.id] ? (
                  <T variant="caption" tone="tertiary">
                    {replyCounts[m.id]}
                  </T>
                ) : null}
              </PressableScale>
            ))}
          </ScrollView>
        ) : null}
      </View>
      {id ? (
        <Conversation
          teamId={id}
          items={main}
          replyCounts={replyCounts}
          loading={loading}
          onPin={pin}
        reactions={reactions}
        onReact={react}
          empty={
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <T variant="serifSmall">Nothing here yet</T>
              <T variant="footnote" tone="secondary" align="center" style={{ maxWidth: 280 }}>
                Share a meeting note with the + button, then call an agent: @tentey answers from it, @recap catches everyone up, @draft writes the follow-up. Long-press anything to pin it.
              </T>
              <Button label="Invite people with a link" size="sm" style={{ marginTop: 10 }} onPress={() => void shareInvite(id, title)} />
            </View>
          }
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  top: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 10, gap: 10 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space.gutter },
  pins: { gap: 8, paddingHorizontal: space.gutter },
  pin: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 7 },
});
