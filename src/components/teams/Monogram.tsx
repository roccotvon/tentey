import { View } from 'react-native';

import { T } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

/** A square monogram for a team or a person. */
export function Monogram({ text, size = 40 }: { text: string; size?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, borderCurve: 'continuous', backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
      <T variant="subhead" weight="600" style={{ fontSize: size * 0.36 }}>
        {initials(text) || '·'}
      </T>
    </View>
  );
}
