import { forwardRef } from 'react';
import { Pressable, type HostInstance, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { haptics } from '@/theme/haptics';
import { SPRING_PRESS } from '@/theme/motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type PressableScaleProps = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  /** Scale while pressed. */
  scaleTo?: number;
  haptic?: keyof typeof haptics | false;
};

/** The base tappable surface: springs down under the finger, with a haptic. */
export const PressableScale = forwardRef<HostInstance, PressableScaleProps>(function PressableScale(
  { scaleTo = 0.97, haptic = 'tap', style, onPressIn, onPressOut, onPress, disabled, ...rest },
  ref,
) {
  const s = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: s.value }],
    opacity: disabled ? 0.45 : 1,
  }));
  return (
    <AnimatedPressable
      ref={ref}
      accessibilityRole="button"
      disabled={disabled}
      {...rest}
      onPressIn={(e) => {
        s.value = withSpring(scaleTo, SPRING_PRESS);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        s.value = withSpring(1, SPRING_PRESS);
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptic) haptics[haptic]();
        onPress?.(e);
      }}
      style={[style, animated]}
    />
  );
});
