import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';

/** The page: a light grey wash, a shade brighter at the top, so white cards stand out on it. Static. */
export function Aurora(_: { focus?: number; intensity?: number }) {
  return <LinearGradient pointerEvents="none" colors={['#EFEFF1', '#E9E9EB', '#E4E4E6']} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />;
}
