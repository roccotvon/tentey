import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { KindIcon } from '@/components/notes/KindIcon';
import { PageHeader, PressableScale, SheetScreen, T } from '@/components/ui';
import { postMessage } from '@/services/social';
import { liveDocFor } from '@/services/liveDocs';
import { useNotes } from '@/state/notes';
import { toast, useUI } from '@/state/ui';
import { useTheme } from '@/theme/ThemeProvider';

const when = (ms: number) => {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

/** Pick one of your notes to drop into a team's channel (`channel`; none is General), or (`to=ask`) to attach in Ask. */
export default function PickNote() {
  const { id, to, channel } = useLocalSearchParams<{ id?: string; to?: string; channel?: string }>();
  const { colors } = useTheme();
  const notes = useNotes((s) => s.notes);
  const [busy, setBusy] = useState(false);
  const ready = useMemo(() => notes.filter((n) => n.status === 'ready').sort((a, b) => b.startedAt - a.startedAt).slice(0, 60), [notes]);

  const pick = async (noteId: string) => {
    const n = ready.find((x) => x.id === noteId);
    if (!n) return;
    if (to === 'ask') {
      useUI.getState().attach(n.id);
      return router.back();
    }
    if (busy || !id) return;
    setBusy(true);
    try {
      await postMessage(id, '', n, undefined, channel || null, undefined, await liveDocFor(id, n));
      router.back();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t share it', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetScreen gap={16}>
      <PageHeader close title={to === 'ask' ? 'Attach a note' : 'Share a note'} />
      {ready.length ? (
        <View style={[styles.list, { backgroundColor: colors.surface }]}>
          {ready.map((n, i) => (
            <PressableScale
              key={n.id}
              haptic="tick"
              scaleTo={0.99}
              disabled={busy}
              onPress={() => void pick(n.id)}
              accessibilityLabel={n.title || 'Untitled'}
              style={[styles.row, i < ready.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}
            >
              <KindIcon note={n} size={30} />
              <T variant="callout" weight="500" numberOfLines={1} style={{ flex: 1 }}>
                {n.title || 'Untitled'}
              </T>
              <T variant="footnote" tone="tertiary">
                {when(n.startedAt)}
              </T>
            </PressableScale>
          ))}
        </View>
      ) : (
        <T variant="footnote" tone="secondary" align="center" style={{ marginTop: 40 }}>
          No notes yet
        </T>
      )}
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  list: { borderRadius: 18, borderCurve: 'continuous', paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingVertical: 8 },
});
