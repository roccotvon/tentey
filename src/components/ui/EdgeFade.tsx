import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';

/** The same colour at zero opacity ("transparent" alone fades through grey on iOS). */
function clear(hex: string) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.replace(/./g, (c) => c + c) : h.slice(0, 6);
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},0)`;
}

/**
 * A soft edge for a scrolling area: content melts into the background instead of being cut off
 * in a hard line. Sits over the scroller, lets every touch through.
 */
export function EdgeFade({ edge, color, size = 28 }: { edge: 'top' | 'bottom'; color: string; size?: number }) {
  const see = clear(color);
  return (
    <LinearGradient
      pointerEvents="none"
      colors={edge === 'top' ? [color, see] : [see, color]}
      style={[styles.fade, { height: size }, edge === 'top' ? { top: 0 } : { bottom: 0 }]}
    />
  );
}

const styles = StyleSheet.create({ fade: { position: 'absolute', left: 0, right: 0 } });
