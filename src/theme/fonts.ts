// One weight per import: the package index requires every weight and italic, and each is a font file in the app.
import { GeistMono_400Regular } from '@expo-google-fonts/geist-mono/400Regular';
import { GeistMono_500Medium } from '@expo-google-fonts/geist-mono/500Medium';
import { GeistMono_600SemiBold } from '@expo-google-fonts/geist-mono/600SemiBold';
import { Geist_300Light } from '@expo-google-fonts/geist/300Light';
import { Geist_400Regular } from '@expo-google-fonts/geist/400Regular';
import { Geist_500Medium } from '@expo-google-fonts/geist/500Medium';
import { Geist_600SemiBold } from '@expo-google-fonts/geist/600SemiBold';
import { Geist_700Bold } from '@expo-google-fonts/geist/700Bold';
import { InstrumentSerif_400Regular } from '@expo-google-fonts/instrument-serif/400Regular';
import { SourceSerif4_400Regular } from '@expo-google-fonts/source-serif-4/400Regular';
import { SourceSerif4_400Regular_Italic } from '@expo-google-fonts/source-serif-4/400Regular_Italic';
import { SourceSerif4_600SemiBold } from '@expo-google-fonts/source-serif-4/600SemiBold';
import type { TextStyle } from 'react-native';

/** The title serif. One weight only. */
export const SERIF = 'InstrumentSerif_400Regular';

/** The reading serif: note bodies, abstracts, answers and section labels. Weight and italic pick the file. */
export const TEXT_SERIF = 'SourceSerif4_400Regular';

/**
 * Tentey's type: Geist for everything you read and press, Instrument Serif for titles, Geist Mono
 * for small labels, clocks and numbers. Each weight is its own font file, so styles pick the
 * family by weight instead of relying on fontWeight (which Android and custom
 * fonts don't honour reliably).
 */
export const FONT_ASSETS = {
  Geist_300Light,
  Geist_400Regular,
  Geist_500Medium,
  Geist_600SemiBold,
  Geist_700Bold,
  GeistMono_400Regular,
  GeistMono_500Medium,
  GeistMono_600SemiBold,
  InstrumentSerif_400Regular,
  SourceSerif4_400Regular,
  SourceSerif4_400Regular_Italic,
  SourceSerif4_600SemiBold,
};

type Weight = NonNullable<TextStyle['fontWeight']>;

const SANS: Record<string, string> = {
  '100': 'Geist_300Light',
  '200': 'Geist_300Light',
  '300': 'Geist_300Light',
  '400': 'Geist_400Regular',
  normal: 'Geist_400Regular',
  '500': 'Geist_500Medium',
  '600': 'Geist_600SemiBold',
  '700': 'Geist_700Bold',
  bold: 'Geist_700Bold',
  '800': 'Geist_700Bold',
  '900': 'Geist_700Bold',
};
const MONO: Record<string, string> = {
  '100': 'GeistMono_400Regular',
  '200': 'GeistMono_400Regular',
  '300': 'GeistMono_400Regular',
  '400': 'GeistMono_400Regular',
  normal: 'GeistMono_400Regular',
  '500': 'GeistMono_500Medium',
  '600': 'GeistMono_600SemiBold',
  '700': 'GeistMono_600SemiBold',
  bold: 'GeistMono_600SemiBold',
  '800': 'GeistMono_600SemiBold',
  '900': 'GeistMono_600SemiBold',
};

export const isMonoFamily = (family?: string) => !!family && family.startsWith('GeistMono');
export const isGeistFamily = (family?: string) => !!family && family.startsWith('Geist');
export const isSerifFamily = (family?: string) => family === SERIF;
export const isTextSerifFamily = (family?: string) => !!family && family.startsWith('SourceSerif4');

/** The Source Serif file for a weight and slant (regular, italic or semibold). */
export function textSerifFor(weight: Weight | number | undefined = '400', italic = false): string {
  if (Number(weight) >= 500 || weight === 'bold') return 'SourceSerif4_600SemiBold';
  return italic ? 'SourceSerif4_400Regular_Italic' : TEXT_SERIF;
}

/** The Geist file for a weight. */
export function fontFor(weight: Weight | number | undefined = '400', mono = false): string {
  const key = String(weight);
  return (mono ? MONO : SANS)[key] ?? (mono ? MONO['400'] : SANS['400']);
}
