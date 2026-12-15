import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DialogHost, IconButton, Layer, PressableScale, ScreenHeader, T } from '@/components/ui';
import { Pin, PinOff, Plus, X } from '@/components/ui/icons';
import { useNotes } from '@/state/notes';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType, space } from '@/theme/tokens';

/** What Tentey knows about you for good: pulled from notes, or added by hand. Pinned ones always go to Ask. */
export default function Memories() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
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
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{ paddingTop: 20, paddingBottom: insets.bottom + 40, paddingHorizontal: space.gutter, gap: 18 }}
        keyboardShouldPersistTaps="handled"
      >
        <ScreenHeader title="Memories" subtitle="What Tentey remembers about you. Ask uses these." />
        <View style={[styles.add, { backgroundColor: colors.surface2, borderColor: colors.border }]}>
          <TextInput
            value={text}
            onChangeText={setText}
            onSubmitEditing={add}
            placeholder="Add something Tentey should know"
            placeholderTextColor={colors.textTertiary}
            style={[inputType.callout, { flex: 1, color: colors.text }]}
            returnKeyType="done"
          />
          <IconButton icon={Plus} label="Add memory" size={30} variant={text.trim() ? 'accent' : 'plain'} onPress={add} />
        </View>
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
                <IconButton icon={m.pinned ? PinOff : Pin} label={m.pinned ? 'Unpin' : 'Pin'} size={30} variant="plain" onPress={() => togglePin(m.id)} />
                <IconButton icon={X} label="Forget" size={30} variant="plain" onPress={() => removeMemory(m.id)} />
              </View>
            ))}
          </Layer>
        ) : (
          <T variant="footnote" tone="tertiary" align="center" style={{ marginTop: 30 }}>
            Nothing yet. Tentey saves the stuff worth remembering as it writes your notes.
          </T>
        )}
      </ScrollView>
      <DialogHost nested />
    </>
  );
}

const styles = StyleSheet.create({
  add: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 14, paddingRight: 6, height: 48 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 12 },
});
