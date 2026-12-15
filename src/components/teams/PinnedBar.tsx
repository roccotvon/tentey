import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';

import { PressableScale, T } from '@/components/ui';
import { ChevronDown, FileText, Pin } from '@/components/ui/icons';
import { plain } from '@/domain/blocks';
import { agentName, people, type TeamMessage } from '@/services/social';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/**
 * What's pinned in this channel, like Discord: one quiet line with the newest pin, and a tap opens
 * the whole list. Each opens its message with its replies.
 */
export function PinnedBar({ teamId, pinned, replyCounts }: { teamId: string; pinned: TeamMessage[]; replyCounts: Record<string, number> }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const byId = people((s) => s.byId);
  // Down to one pin: the list closes (one pin opens straight away).
  if (open && pinned.length < 2) setOpen(false);
  if (!pinned.length) return null;
  const text = (m: TeamMessage) => m.note?.title || plain(m.body).replace(/\s+/g, ' ');
  const who = (m: TeamMessage) => (m.agent ? agentName(m.agent, teamId) : m.author ? byId[m.author]?.name || (byId[m.author] ? `@${byId[m.author].username}` : '') : '');
  const go = (m: TeamMessage) => router.push({ pathname: '/team/thread', params: { id: teamId, msg: m.id } });

  return (
    <Animated.View layout={LinearTransition.duration(200)} style={[styles.wrap, { backgroundColor: colors.surface }]}>
      <PressableScale
        haptic="tick"
        scaleTo={0.99}
        onPress={() => (pinned.length === 1 ? go(pinned[0]) : setOpen((o) => !o))}
        style={styles.bar}
        accessibilityLabel={pinned.length === 1 ? `Pinned: ${text(pinned[0])}` : `${pinned.length} pinned. ${open ? 'Hide' : 'Show'}`}
      >
        <Pin size={14} color={colors.textSecondary} strokeWidth={2} />
        <T variant="footnote" weight="600">
          {pinned.length === 1 ? 'Pinned' : `${pinned.length} pinned`}
        </T>
        {!open ? (
          <T variant="footnote" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
            {text(pinned[0])}
          </T>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {pinned.length > 1 ? (
          <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
            <ChevronDown size={15} color={colors.textTertiary} strokeWidth={2} />
          </View>
        ) : null}
      </PressableScale>
      {open ? (
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)} style={{ paddingBottom: 6 }}>
          {pinned.slice(0, 8).map((m) => (
            <PressableScale key={m.id} haptic="tick" scaleTo={0.99} onPress={() => go(m)} style={[styles.item, { borderTopColor: colors.border }]} accessibilityLabel={`Open ${text(m)}`}>
              {m.note ? <FileText size={14} color={colors.textSecondary} strokeWidth={1.8} /> : <View style={{ width: 14 }} />}
              <View style={{ flex: 1 }}>
                <T variant="footnote" numberOfLines={2}>
                  {text(m)}
                </T>
                <T variant="caption" tone="tertiary">
                  {[who(m), replyCounts[m.id] ? `${replyCounts[m.id]} ${replyCounts[m.id] === 1 ? 'reply' : 'replies'}` : null].filter(Boolean).join('  ·  ')}
                </T>
              </View>
            </PressableScale>
          ))}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginHorizontal: space.gutter, borderRadius: 14, overflow: 'hidden' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, paddingVertical: 9 },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth },
});
