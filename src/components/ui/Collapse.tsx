import { useEffect, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { EASE_OUT } from '@/theme/motion';

/**
 * Opens and closes its content by animating height, fade and a small lift
 * together, so whatever sits below glides instead of jumping. Content stays
 * mounted. Put spacing inside (`gapBelow`) so a closed section leaves none.
 */
export function Collapse({
  open,
  children,
  duration = 240,
  gapBelow = 0,
  style,
}: {
  open: boolean;
  children: ReactNode;
  duration?: number;
  gapBelow?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const [h, setH] = useState(0);
  const p = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    p.value = withTiming(open ? 1 : 0, { duration, easing: EASE_OUT });
  }, [open, duration, p]);

  const anim = useAnimatedStyle(() => ({
    // Fully open it follows its content (which can still grow after the first measure, like a grid
    // that lays out once it knows its width); a fixed height only while it opens or closes.
    height: open && p.value >= 1 ? undefined : h ? h * p.value : open ? undefined : 0,
    opacity: p.value,
    transform: [{ translateY: (1 - p.value) * -8 }],
  }));

  return (
    <Animated.View style={[{ overflow: 'hidden' }, anim, style]} pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
      <View onLayout={(e: LayoutChangeEvent) => setH(e.nativeEvent.layout.height)} style={{ paddingBottom: gapBelow }}>
        {children}
      </View>
    </Animated.View>
  );
}
