import { Image } from 'expo-image';

import { Monogram } from './Monogram';

/** A team's picture, or its initials when it has none. Same rounded square either way. */
export function TeamAvatar({ name, photo, size = 40 }: { name: string; photo?: string | null; size?: number }) {
  if (!photo) return <Monogram text={name} size={size} />;
  return <Image source={{ uri: photo }} style={{ width: size, height: size, borderRadius: size * 0.3, borderCurve: 'continuous' }} contentFit="cover" accessibilityIgnoresInvertColors />;
}
