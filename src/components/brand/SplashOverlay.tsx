import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';

import { useReducedMotionPreference } from '@/hooks/use-reduced-motion';

import { TentMark } from './TentMark';

/**
 * Takes over from the native splash (white, the tent at the same size and place) the moment the app
 * is ready, so there's no flash: the tent dips, then opens up and fades as the app shows through.
 * About half a second, once per launch. Reduce Motion: a plain fade.
 */
export function SplashOverlay() {
  const reduced = useReducedMotionPreference();
  const [done, setDone] = useState(false);
  const scale = useSharedValue(1);
  const fade = useSharedValue(1);

  useEffect(() => {
    const finish = () => setDone(true);
    if (reduced) {
      fade.value = withTiming(0, { duration: 220 }, (ok) => ok && runOnJS(finish)());
      return;
    }
    scale.value = withSequence(
      withTiming(0.9, { duration: 160, easing: Easing.out(Easing.quad) }),
      withTiming(9, { duration: 420, easing: Easing.in(Easing.cubic) }),
    );
    fade.value = withDelay(330, withTiming(0, { duration: 250, easing: Easing.out(Easing.quad) }, (ok) => ok && runOnJS(finish)()));
  }, [reduced, scale, fade]);

  const page = useAnimatedStyle(() => ({ opacity: fade.value }));
  const mark = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  if (done) return null;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.page, page]}>
      <Animated.View style={mark}>
        {/* The native splash draws splash-icon.png 120 wide; the tent fills about 90% of it. */}
        <TentMark size={108} color="#111110" />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
});
