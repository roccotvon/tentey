import { ScrollView, StyleSheet, View } from 'react-native';

import { PressableScale, T } from '@/components/ui';
import { Hash, Plus } from '@/components/ui/icons';
import { GENERAL, type Channel } from '@/services/social';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

/**
 * The team's channels in a row along the top: #general first, then the ones members made, then +.
 * Tap to switch; long-press one you may manage to rename or delete it.
 */
export function ChannelBar({
  channels,
  current,
  onSelect,
  onCreate,
  onManage,
}: {
  channels: Channel[];
  /** The open channel; null is General. */
  current: string | null;
  onSelect: (id: string | null) => void;
  onCreate: () => void;
  onManage?: (c: Channel) => void;
}) {
  const all: { id: string | null; name: string; channel?: Channel }[] = [{ id: null, name: GENERAL }, ...channels.map((c) => ({ id: c.id, name: c.name, channel: c }))];
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.row}>
      {all.map((c) => (
        <Pill
          key={c.id ?? GENERAL}
          name={c.name}
          selected={c.id === current}
          onPress={() => onSelect(c.id)}
          onLongPress={c.channel && onManage ? () => onManage(c.channel!) : undefined}
        />
      ))}
      <AddPill onPress={onCreate} />
    </ScrollView>
  );
}

function Pill({ name, selected, onPress, onLongPress }: { name: string; selected: boolean; onPress: () => void; onLongPress?: () => void }) {
  const { colors } = useTheme();
  return (
    <PressableScale
      haptic="tick"
      scaleTo={0.96}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={360}
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={`${name} channel`}
      accessibilityHint={onLongPress ? 'Long press to rename or delete' : undefined}
      style={[styles.pill, { backgroundColor: selected ? colors.accent : colors.surface, borderColor: selected ? colors.accentEdge : colors.border }]}
    >
      <Hash size={13} color={selected ? colors.onAccent : colors.textTertiary} strokeWidth={2} />
      <T variant="footnote" weight="600" numberOfLines={1} style={{ maxWidth: 160, color: selected ? colors.onAccent : colors.text }}>
        {name}
      </T>
    </PressableScale>
  );
}

function AddPill({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <PressableScale haptic="tick" scaleTo={0.96} onPress={onPress} accessibilityLabel="New channel" style={[styles.pill, styles.add, { borderColor: colors.borderStrong }]}>
      <Plus size={14} color={colors.text} strokeWidth={2} />
      <View>
        <T variant="footnote" weight="500">
          Channel
        </T>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: { gap: 6, paddingHorizontal: space.gutter },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 32, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  add: { borderStyle: 'dashed', borderWidth: 1 },
});
