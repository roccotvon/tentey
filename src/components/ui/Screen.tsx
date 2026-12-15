import { Children, forwardRef, isValidElement, type ReactNode } from 'react';
import { ScrollView, type ScrollViewInstance, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';

import { DialogHost } from './DialogHost';
import { layout, space } from '@/theme/tokens';

type Props = Omit<ScrollViewProps, 'contentContainerStyle'> & {
  children: ReactNode;
  gap?: number;
  contentStyle?: StyleProp<ViewStyle>;
  /** Fade the page's sections in as it opens (default on). */
  stagger?: boolean;
};

/**
 * Every scrolling page scrolls the same way: white page, the same gutters and spacing, no scroll bar,
 * the keyboard tucks away on drag, and the end clears the tab bar (tabs) or the home indicator (sheets).
 * Sections fade in, nearly together, as the page opens: no bounce, no slide.
 */
function make(kind: 'tab' | 'sheet') {
  return forwardRef<ScrollViewInstance, Props>(function Screen({ children, gap = 20, contentStyle, style, stagger = kind === 'sheet', ...rest }, ref) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const top = kind === 'tab' ? insets.top + 6 : process.env.EXPO_OS === 'web' ? insets.top + 14 : 14;
    const bottom = kind === 'tab' ? insets.bottom + layout.tabBarHeight + 36 : insets.bottom + 32;
    const page = (
      <ScrollView
        ref={ref}
        style={[{ flex: 1, backgroundColor: colors.bg }, style]}
        contentContainerStyle={[{ paddingTop: top, paddingBottom: bottom, paddingHorizontal: space.gutter, gap }, contentStyle]}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        {...rest}
      >
        {stagger
          ? Children.toArray(children)
              .filter(isValidElement)
              .map((child, i) => (
                <Reveal key={child.key ?? i} i={i}>
                  {child}
                </Reveal>
              ))
          : children}
      </ScrollView>
    );
    // Popups opened from a sheet have to draw inside it (see DialogHost).
    return kind === 'sheet' ? (
      <>
        {page}
        <DialogHost nested />
      </>
    ) : (
      page
    );
  });
}

export const TabScreen = make('tab');
export const SheetScreen = make('sheet');

/** Fades a block in. `i` offsets it a touch (20 ms a step, at most 80) so a page settles top to bottom. */
export function Reveal({ i = 0, children, style }: { i?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Animated.View entering={FadeIn.duration(200).delay(Math.min(i, 4) * 20).easing(Easing.out(Easing.quad))} style={style}>
      {children}
    </Animated.View>
  );
}
