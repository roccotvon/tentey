import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useId } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, Line, Path, Pattern, Rect } from 'react-native-svg';

import type { Banner } from '@/domain/types';

/** Bookcloth colours: the muted tones of a journal's cover. */
export const TONES: { id: string; label: string; color: string; ink: string }[] = [
  { id: 'ink', label: 'Ink', color: '#1C1C1E', ink: '#3A3A3C' },
  { id: 'graphite', label: 'Graphite', color: '#3A3936', ink: '#4A4945' },
  { id: 'forest', label: 'Forest', color: '#2E4636', ink: '#3E5C48' },
  { id: 'oxblood', label: 'Oxblood', color: '#5E1F2A', ink: '#7A2C39' },
  { id: 'walnut', label: 'Walnut', color: '#5A4632', ink: '#6E5741' },
  { id: 'ochre', label: 'Ochre', color: '#B0843A', ink: '#C49A50' },
  { id: 'sand', label: 'Sand', color: '#D8CCB6', ink: '#CBBDA3' },
  { id: 'stone', label: 'Stone', color: '#E6E3DC', ink: '#D6D2C8' },
];

/** Paper patterns, drawn in ink on cream like a notebook's endpapers. */
export const PATTERNS: { id: string; label: string }[] = [
  { id: 'ruled', label: 'Ruled' },
  { id: 'grid', label: 'Grid' },
  { id: 'dots', label: 'Dots' },
  { id: 'hatch', label: 'Hatch' },
  { id: 'waves', label: 'Waves' },
];

const PAPER = '#F4F1EA';
const RULE = '#C9C2B4';

function PatternArt({ id }: { id: string }) {
  const pid = `p${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const tile =
    id === 'grid' ? (
      <Pattern id={pid} width={16} height={16} patternUnits="userSpaceOnUse">
        <Path d="M16 0H0V16" fill="none" stroke={RULE} strokeWidth={0.8} />
      </Pattern>
    ) : id === 'dots' ? (
      <Pattern id={pid} width={14} height={14} patternUnits="userSpaceOnUse">
        <Circle cx={7} cy={7} r={1.2} fill={RULE} />
      </Pattern>
    ) : id === 'hatch' ? (
      <Pattern id={pid} width={10} height={10} patternUnits="userSpaceOnUse">
        <Path d="M0 10L10 0" stroke={RULE} strokeWidth={0.8} />
      </Pattern>
    ) : id === 'waves' ? (
      <Pattern id={pid} width={40} height={14} patternUnits="userSpaceOnUse">
        <Path d="M0 7 Q10 1 20 7 T40 7" fill="none" stroke={RULE} strokeWidth={0.9} />
      </Pattern>
    ) : (
      <Pattern id={pid} width={8} height={18} patternUnits="userSpaceOnUse">
        <Line x1={0} y1={17.5} x2={8} y2={17.5} stroke={RULE} strokeWidth={0.8} />
      </Pattern>
    );
  return (
    <Svg width="100%" height="100%">
      <Defs>{tile}</Defs>
      <Rect width="100%" height="100%" fill={PAPER} />
      <Rect width="100%" height="100%" fill={`url(#${pid})`} />
      {id === 'ruled' ? <Line x1={44} y1={0} x2={44} y2="100%" stroke="#D9A3A3" strokeWidth={1} /> : null}
    </Svg>
  );
}

/** Draws a banner. A missing photo (deleted, or a shared copy) draws nothing. */
export function NoteBanner({ banner, style }: { banner: Banner; style?: StyleProp<ViewStyle> }) {
  if (banner.kind === 'photo') {
    return (
      <View style={[styles.base, style]}>
        <Image source={{ uri: banner.uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} />
      </View>
    );
  }
  if (banner.kind === 'pattern') {
    return (
      <View style={[styles.base, style]}>
        <PatternArt id={banner.id} />
      </View>
    );
  }
  const tone = TONES.find((t) => t.id === banner.id) ?? TONES[0];
  return (
    <View style={[styles.base, { backgroundColor: tone.color }, style]}>
      {/* A faint cloth weave so a flat colour still reads as a cover. */}
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <Pattern id={`w${tone.id}`} width={4} height={4} patternUnits="userSpaceOnUse">
            <Path d="M0 4L4 0" stroke={tone.ink} strokeWidth={0.6} opacity={0.45} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#w${tone.id})`} />
      </Svg>
    </View>
  );
}

/** Whether a banner can be seen by someone else (photos live only on this phone). */
export const shareableBanner = (b?: Banner): Banner | undefined => (b && b.kind !== 'photo' ? b : undefined);

/** Lets them pick a photo, copies it into the app's documents (the picker's copy is temporary), and returns the banner. */
export async function pickPhotoBanner(noteId: string): Promise<Banner | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [3, 1], quality: 0.8 });
  const asset = res.canceled ? null : res.assets?.[0];
  if (!asset) return null;
  if (process.env.EXPO_OS === 'web') return { kind: 'photo', uri: asset.uri };
  try {
    const dir = new Directory(Paths.document, 'banners');
    if (!dir.exists) dir.create({ intermediates: true });
    const dest = new File(dir, `${noteId}-${Date.now()}.jpg`);
    new File(asset.uri).copy(dest);
    return { kind: 'photo', uri: dest.uri };
  } catch {
    return { kind: 'photo', uri: asset.uri };
  }
}

const styles = StyleSheet.create({
  base: { overflow: 'hidden' },
});
