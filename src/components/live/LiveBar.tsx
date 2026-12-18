import { StyleSheet, View } from 'react-native';

import { T } from '@/components/ui';
import { initials, type LivePeer, type LiveStatus } from '@/services/liveDocs';
import { useTheme } from '@/theme/ThemeProvider';

/** Whether a live doc is live, whose team it's in, and who else has it open, in their cursor colours. */
export function LiveBar({ status, team, peers }: { status: LiveStatus; team?: string; peers: LivePeer[] }) {
  const { colors } = useTheme();
  // The same person on two devices is one face.
  const people: LivePeer[] = [];
  for (const p of peers) if (!people.some((x) => x.user === p.user)) people.push(p);
  const shown = people.slice(0, 5);
  const more = people.length - shown.length;
  const label = status === 'live' ? 'Live' : status === 'offline' ? 'Offline' : status === 'opening' ? 'Connecting' : status === 'gone' ? 'No access' : 'Not available';
  const on = status === 'live';
  const here = people.length ? `${people.map((p) => p.name).join(', ')} ${people.length === 1 ? 'is' : 'are'} here` : 'Only you are here';
  return (
    <View style={styles.bar} accessible accessibilityLabel={`${label}${team ? `, ${team}` : ''}. ${here}`}>
      <View style={[styles.dot, on ? { backgroundColor: colors.text } : { borderWidth: 1.5, borderColor: colors.textTertiary }]} />
      <T variant="subhead" tone={on ? 'primary' : 'secondary'}>
        {label}
      </T>
      {team ? (
        <T variant="footnote" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
          {team}
        </T>
      ) : null}
      <View style={styles.faces}>
        {shown.map((p) => (
          <View key={p.user} style={[styles.face, { backgroundColor: p.color, borderColor: colors.bg }]}>
            <T variant="caption" style={styles.faceText}>
              {initials(p.name)}
            </T>
          </View>
        ))}
        {more > 0 && (
          <View style={[styles.face, { backgroundColor: colors.surface3, borderColor: colors.bg }]}>
            <T variant="caption" tone="secondary" style={{ fontSize: 10 }}>
              +{more}
            </T>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  faces: { flexDirection: 'row', marginLeft: 'auto', paddingLeft: 4 },
  face: { width: 26, height: 26, borderRadius: 13, marginLeft: -5, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  faceText: { color: '#fff', fontSize: 10, letterSpacing: 0.2 },
});
