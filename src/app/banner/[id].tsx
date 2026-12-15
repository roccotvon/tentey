import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { NoteBanner, PATTERNS, pickPhotoBanner, TONES } from '@/components/notes/Banner';
import { Button, PageHeader, PressableScale, SectionLabel, SheetScreen, T } from '@/components/ui';
import { ImagePlus } from '@/components/ui/icons';
import type { Banner } from '@/domain/types';
import { useNotes } from '@/state/notes';
import { useTheme } from '@/theme/ThemeProvider';

const same = (a?: Banner, b?: Banner) => !!a && !!b && a.kind === b.kind && (a.kind === 'photo' ? a.uri === (b as { uri: string }).uri : a.id === (b as { id: string }).id);

/** Pick a note's banner: a cover colour, a paper pattern, or your own photo. */
export default function BannerPicker() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const note = useNotes((s) => s.notes.find((n) => n.id === id));
  const update = useNotes((s) => s.update);
  if (!note) return null;

  const choose = (banner: Banner | undefined) => {
    update(note.id, { banner, updatedAt: Date.now() });
    router.back();
  };

  const option = (banner: Banner, label: string, key: string) => {
    const on = same(note.banner, banner);
    return (
      <PressableScale key={key} haptic="tick" onPress={() => choose(banner)} style={styles.option} accessibilityLabel={label} accessibilityState={{ selected: on }}>
        <NoteBanner banner={banner} style={[styles.swatch, { borderColor: on ? colors.text : colors.border, borderWidth: on ? 2 : StyleSheet.hairlineWidth }]} />
        <T variant="caption" tone={on ? 'primary' : 'secondary'} align="center">
          {label}
        </T>
      </PressableScale>
    );
  };

  return (
    <SheetScreen gap={22}>
      <PageHeader close title="Banner" sub="A cover for this note." />

      <PressableScale
        haptic="tap"
        onPress={async () => {
          const b = await pickPhotoBanner(note.id);
          if (b) choose(b);
        }}
        style={[styles.photo, { backgroundColor: colors.surface }]}
      >
        <ImagePlus size={20} color={colors.text} strokeWidth={1.7} />
        <View style={{ flex: 1 }}>
          <T variant="callout" weight="600">
            Use a photo
          </T>
          <T variant="footnote" tone="secondary">
            From your library. Stays on this phone.
          </T>
        </View>
      </PressableScale>

      <View style={{ gap: 10 }}>
        <SectionLabel>Cover colours</SectionLabel>
        <View style={styles.grid}>
          {TONES.map((t) => option({ kind: 'tone', id: t.id }, t.label, t.id))}
        </View>
      </View>

      <View style={{ gap: 10 }}>
        <SectionLabel>Paper</SectionLabel>
        <View style={styles.grid}>
          {PATTERNS.map((p) => option({ kind: 'pattern', id: p.id }, p.label, p.id))}
        </View>
      </View>

      {note.banner ? <Button label="Remove banner" variant="ghost" onPress={() => choose(undefined)} /> : null}
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  photo: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  option: { width: '30.5%', gap: 6 },
  swatch: { height: 56, borderRadius: 12, borderCurve: 'continuous' },
});
