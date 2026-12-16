import { Platform, type TextStyle } from 'react-native';

import { fontFor, SERIF, TEXT_SERIF } from './fonts';

/**
 * Tentey design tokens. A professional note taker: white paper, ink-black type and controls, soft
 * grey cards, one serif for titles. No colour except the red recording dot. Dark mode is the same
 * system on true black.
 */

export type ColorScheme = 'light' | 'dark';

export type Palette = {
  bg: string;
  bgElevated: string;
  /** Cards on the page. */
  surface: string;
  /** Fields, chips and pressed rows. */
  surface2: string;
  surface3: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  textInverse: string;
  /** Primary controls: ink in light mode, paper in dark mode. */
  accent: string;
  onAccent: string;
  /** Hairline around primary controls. */
  accentEdge: string;
  glassTint: 'light' | 'dark';
  scrim: string;
  danger: string;
  dangerSoft: string;
  /** The recording dot: the one colour Tentey uses. */
  live: string;
  /** Highlighted words in summaries. */
  mark: string;
};

const light: Palette = {
  bg: '#FFFFFF',
  bgElevated: '#FFFFFF',
  surface: '#F5F5F3',
  surface2: '#EDEDEA',
  surface3: '#E2E2DE',
  border: 'rgba(17,17,15,0.08)',
  borderStrong: 'rgba(17,17,15,0.16)',
  text: '#111110',
  // Three stepped greys (CIE lightness 5, 34, 47). Tertiary is the lightest that still reads at 4.5:1
  // (WCAG AA for body text) on the page and on cards; it used to be 2.5 to 2.8:1.
  textSecondary: '#50504C',
  textTertiary: '#70706A',
  textInverse: '#FFFFFF',
  accent: '#111110',
  onAccent: '#FFFFFF',
  accentEdge: '#111110',
  glassTint: 'light',
  scrim: 'rgba(0,0,0,0.28)',
  danger: '#D93025',
  dangerSoft: 'rgba(217,48,37,0.08)',
  live: '#E5372C',
  mark: 'rgba(17,17,15,0.07)',
};

const dark: Palette = {
  bg: '#000000',
  bgElevated: '#0B0B0C',
  surface: '#111112',
  surface2: '#1B1B1D',
  surface3: '#262628',
  border: 'rgba(255,255,255,0.09)',
  borderStrong: 'rgba(255,255,255,0.18)',
  text: '#F3F3F0',
  // Tertiary reads at 4.5:1 on black and the dark surfaces (it was about 3:1).
  textSecondary: 'rgba(243,243,240,0.68)',
  textTertiary: 'rgba(243,243,240,0.48)',
  textInverse: '#0A0A0B',
  accent: '#F3F3F0',
  onAccent: '#0A0A0B',
  accentEdge: '#F3F3F0',
  glassTint: 'dark',
  scrim: 'rgba(0,0,0,0.62)',
  danger: '#FF5A4F',
  dangerSoft: 'rgba(255,90,79,0.14)',
  live: '#FF453A',
  mark: 'rgba(255,255,255,0.10)',
};

export const palettes: Record<ColorScheme, Palette> = { dark, light };

export const space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 48,
  /** Standard horizontal screen gutter. */
  gutter: 20,
} as const;

export const radius = {
  xs: 8,
  sm: 12,
  md: 16,
  lg: 22,
  xl: 28,
  xxl: 36,
  pill: 999,
} as const;

const sans = (weight: '300' | '400' | '500' | '600' | '700') => ({ fontFamily: fontFor(weight), fontWeight: weight });
const mono = (weight: '400' | '500' | '600') => ({ fontFamily: fontFor(weight, true), fontWeight: weight });
const serif = { fontFamily: SERIF, fontWeight: '400' } as const;
const text = (weight: '400' | '600' = '400') => ({ fontFamily: TEXT_SERIF, fontWeight: weight });

/**
 * Text styles for TextInput. Same faces as `type`, without lineHeight: on iPhone a lineHeight in a
 * one-line input pushes the text off centre and clips it, and in a growing one it jumps as you type.
 */
export const inputType = {
  get body() {
    const { lineHeight: _l, ...t } = type.body;
    return t;
  },
  get callout() {
    const { lineHeight: _l, ...t } = type.callout;
    return t;
  },
};

/** Tentey's type scale: Geist for reading and UI, Instrument Serif for titles, Geist Mono for small labels. */
export const type = {
  /** Serif titles: the note's name, screen titles, onboarding headlines. */
  serifHero: { fontSize: 44, lineHeight: 48, letterSpacing: -0.8, ...serif },
  serifTitle: { fontSize: 34, lineHeight: 40, letterSpacing: -0.6, ...serif },
  serif: { fontSize: 26, lineHeight: 31, letterSpacing: -0.3, ...serif },
  serifSmall: { fontSize: 21, lineHeight: 26, letterSpacing: -0.2, ...serif },
  hero: { fontSize: 44, lineHeight: 48, letterSpacing: -1.8, ...sans('600') },
  display: { fontSize: 34, lineHeight: 40, letterSpacing: -1.2, ...sans('600') },
  title1: { fontSize: 28, lineHeight: 34, letterSpacing: -0.9, ...sans('600') },
  title2: { fontSize: 22, lineHeight: 28, letterSpacing: -0.6, ...sans('600') },
  title3: { fontSize: 19, lineHeight: 24, letterSpacing: -0.4, ...sans('600') },
  headline: { fontSize: 17, lineHeight: 22, letterSpacing: -0.3, ...sans('600') },
  body: { fontSize: 17, lineHeight: 24, letterSpacing: -0.25, ...sans('400') },
  callout: { fontSize: 15, lineHeight: 21, letterSpacing: -0.15, ...sans('400') },
  subhead: { fontSize: 14, lineHeight: 19, letterSpacing: -0.1, ...sans('500') },
  footnote: { fontSize: 13, lineHeight: 18, letterSpacing: -0.05, ...sans('400') },
  caption: { fontSize: 12, lineHeight: 16, letterSpacing: 0, ...sans('500') },
  /** Section labels, set like a journal's running heads: small serif capitals, widely spaced. */
  overline: { fontSize: 11.5, lineHeight: 15, letterSpacing: 1.6, textTransform: 'uppercase', ...text('600') },
  /** Reading serif for note bodies, abstracts and Tentey's answers. */
  prose: { fontSize: 17.5, lineHeight: 28, letterSpacing: -0.1, ...text() },
  proseSmall: { fontSize: 15.5, lineHeight: 24, letterSpacing: -0.05, ...text() },
  proseHeading: { fontSize: 19, lineHeight: 26, letterSpacing: -0.2, ...text('600') },
  abstract: { fontSize: 16, lineHeight: 25, letterSpacing: -0.05, fontStyle: 'italic', ...text() },
  /** Reading type for journal entries: same family, lighter and roomier. */
  reading: { fontSize: 18, lineHeight: 29, letterSpacing: -0.15, ...sans('400') },
  readingTitle: { fontSize: 30, lineHeight: 36, letterSpacing: -1, ...sans('600') },
  /** Timers and clocks. */
  clock: { fontSize: 64, lineHeight: 70, letterSpacing: -3, fontVariant: ['tabular-nums'], ...sans('500') },
  mono: { fontSize: 13, lineHeight: 18, ...mono('500') },
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof type;

export const shadow = {
  soft: Platform.select({
    ios: { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } },
    android: { elevation: 6 },
    default: { boxShadow: '0 8px 28px rgba(0,0,0,0.14)' },
  }),
  lifted: Platform.select({
    ios: { shadowColor: '#000', shadowOpacity: 0.28, shadowRadius: 30, shadowOffset: { width: 0, height: 18 } },
    android: { elevation: 14 },
    default: { boxShadow: '0 18px 48px rgba(0,0,0,0.32)' },
  }),
} as const;

/** Layout constants shared by the tab bar and the screens that sit above it. */
export const layout = {
  /** Widest a page gets: on iPad and Mac, pages sit centred at a comfortable reading width. */
  readable: 720,
  tabBarHeight: 56,
  timelineHourHeight: 64,
  timelineStartHour: 6,
  timelineEndHour: 24,
} as const;
