import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { IconButton, Layer, PageHeader, PressableScale, SheetScreen, T, TextField } from '@/components/ui';
import { Pin, PinOff, Plus, X } from '@/components/ui/icons';
import { useNotes } from '@/state/notes';
import { useTheme } from '@/theme/ThemeProvider';

/** What Tentey knows about you for good: pulled from notes, or added by hand. Pinned ones always go to Ask. */
export default function Memories() {
  const { colors } = useTheme();
  const memories = useNotes((s) => s.memories);
  const { addMemory, removeMemory, togglePin } = useNotes.getState();
  const [text, setText] = useState('');
  const sorted = [...memories].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAt - a.createdAt);

  const add = () => {
    if (!text.trim()) return;
    addMemory(text);
    setText('');
  };

  return (
    <SheetScreen gap={18}>
      <PageHeader close title="Memories" sub="What Tentey remembers about you. Ask uses these." />
      <TextField
        value={text}
        onChangeText={setText}
        onSubmitEditing={add}
        placeholder="Add something Tentey should know"
        returnKeyType="done"
        style={{ paddingRight: 8 }}
        right={<IconButton icon={Plus} label="Add memory" size={34} variant={text.trim() ? 'accent' : 'plain'} onPress={add} />}
      />
      {sorted.length ? (
        <Layer depth={1} radius={22} padding={0} style={{ paddingHorizontal: 16 }}>
          {sorted.map((m, i) => (
            <View key={m.id} style={[styles.row, i < sorted.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
              <PressableScale
                haptic="tick"
                style={{ flex: 1 }}
                disabled={!m.noteId}
                onPress={() => m.noteId && router.push({ pathname: '/note/[id]', params: { id: m.noteId } })}
              >
                <T variant="callout">{m.text}</T>
              </PressableScale>
              <IconButton icon={m.pinned ? PinOff : Pin} label={m.pinned ? 'Unpin' : 'Pin'} size={34} variant="plain" onPress={() => togglePin(m.id)} />
              <IconButton icon={X} label="Forget" size={34} variant="plain" onPress={() => removeMemory(m.id)} />
            </View>
          ))}
        </Layer>
      ) : (
        <T variant="footnote" tone="tertiary" align="center" style={{ marginTop: 30 }}>
          Nothing yet. Tentey saves the stuff worth remembering as it writes your notes.
        </T>
      )}
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 12 },
});
