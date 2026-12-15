import { createElement } from 'react';
import { View } from 'react-native';

import { TentTile } from '@/components/brand/TentMark';
import { skillIcon } from '@/features/skills/icons';
import { useTheme } from '@/theme/ThemeProvider';

/** An agent's little tile: Tentey's tent, or the skill's icon, on a soft grey square. */
export function AgentMark({ slug, icon, size = 20, live = false }: { slug: string; icon: string; size?: number; live?: boolean }) {
  const { colors } = useTheme();
  if (slug === 'tentey') return <TentTile size={size} live={live} soft />;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, borderCurve: 'continuous', backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center', opacity: live ? 0.7 : 1 }}>
      {createElement(skillIcon(icon), { size: size * 0.56, color: colors.text, strokeWidth: 1.8 })}
    </View>
  );
}
