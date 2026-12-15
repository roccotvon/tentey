import { Platform, type TextStyle } from 'react-native';

/**
 * Tentey's light palette, copied from the phone app (src/theme/tokens.ts) until both apps share
 * packages/core. Monochrome: black is the accent, no blue anywhere.
 */
export const color = {
  bg: '#FFFFFF',
  sidebar: '#F5F5F3',
  surface: '#F5F5F3',
  surface2: '#EDEDEA',
  surface3: '#E2E2DE',
  border: 'rgba(17,17,15,0.08)',
  borderStrong: 'rgba(17,17,15,0.16)',
  text: '#111110',
  textSecondary: '#62625D',
  textTertiary: '#9C9C96',
  accent: '#111110',
  onAccent: '#FFFFFF',
  scrim: 'rgba(17,17,15,0.18)',
  danger: '#D93025',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 48,
} as const;

export const radius = { sm: 6, md: 10, lg: 14 } as const;

/** How long a fade takes. Panes, the search box and messages all use it, so motion feels like one thing. */
export const FADE_MS = 180;

type Weight = '400' | '500' | '600';

/**
 * The font files ship inside each app (modules/tentey-native/fonts). macOS finds a face by its
 * PostScript name; Windows (DirectWrite) finds the family "Geist" and picks the face by weight.
 */
const GEIST_MAC: Record<Weight, string> = {
  '400': 'Geist-Regular',
  '500': 'Geist-Medium',
  '600': 'Geist-SemiBold',
};

export function sans(weight: Weight = '400'): TextStyle {
  if (Platform.OS === 'macos') return { fontFamily: GEIST_MAC[weight] };
  return { fontFamily: 'Geist', fontWeight: weight };
}

export const serif: TextStyle =
  Platform.OS === 'macos'
    ? { fontFamily: 'InstrumentSerif-Regular' }
    : { fontFamily: 'Instrument Serif', fontWeight: '400' };

export const type = {
  pageTitle: {
    ...serif,
    fontSize: 40,
    lineHeight: 46,
    color: color.text,
    letterSpacing: -0.2,
  } as TextStyle,
  body: {
    ...sans('400'),
    fontSize: 14,
    lineHeight: 21,
    color: color.text,
  } as TextStyle,
  secondary: {
    ...sans('400'),
    fontSize: 14,
    lineHeight: 21,
    color: color.textSecondary,
  } as TextStyle,
  label: {
    ...sans('500'),
    fontSize: 13,
    lineHeight: 18,
    color: color.text,
  } as TextStyle,
  small: {
    ...sans('400'),
    fontSize: 12,
    lineHeight: 16,
    color: color.textTertiary,
  } as TextStyle,
};
