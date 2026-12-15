import { Children, forwardRef, isValidElement, type ReactNode } from 'react';
import { ScrollView, type ScrollViewInstance, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { layout, space } from '@/theme/tokens';

type Props = Omit<ScrollViewProps, 'contentContainerStyle'> & {
  children: ReactNode;
  gap?: number;
  contentStyle?: StyleProp<ViewStyle>;
  /** Fade each section up in turn when the page opens (default on). */
  stagger?: boolean;
};

/**
 * Every scrolling page scrolls the same way: white page, the same gutters and spacing, no scroll bar,
 * the keyboard tucks away on drag, and the end clears the tab bar (tabs) or the home indicator (sheets).
 * Sections fade up one after another as the page opens.
 */
function make(kind: 'tab' | 'sheet') {
  return forwardRef<ScrollViewInstance, Props>(function Screen({ children, gap = 22, contentStyle, style, stagger = true, ...rest }, ref) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const top = kind === 'tab' ? insets.top + 14 : process.env.EXPO_OS === 'web' ? insets.top + 20 : 24;
    const bottom = kind === 'tab' ? insets.bottom + layout.tabBarHeight + 36 : insets.bottom + 32;
    return (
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
  });
}

export const TabScreen = make('tab');
export const SheetScreen = make('sheet');

/** Fades a block up into place. `i` staggers a list so rows arrive one after another. */
export function Reveal({ i = 0, children, style }: { i?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Animated.View entering={FadeInDown.duration(380).delay(Math.min(i, 10) * 45).springify().damping(18)} style={style}>
      {children}
    </Animated.View>
  );
}
