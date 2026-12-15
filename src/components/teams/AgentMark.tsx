import { createElement } from 'react';
import { View } from 'react-native';

import { TentTile } from '@/components/brand/TentMark';
import { skillIcon } from '@/features/skills/icons';
import { useTheme } from '@/theme/ThemeProvider';

/** An agent's little tile: Tentey's tent, or the skill's icon on the same black square. */
export function AgentMark({ slug, icon, size = 20, live = false }: { slug: string; icon: string; size?: number; live?: boolean }) {
  const { colors } = useTheme();
  if (slug === 'tentey') return <TentTile size={size} live={live} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, borderCurve: 'continuous', backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', opacity: live ? 0.85 : 1 }}>
      {createElement(skillIcon(icon), { size: size * 0.58, color: colors.bg, strokeWidth: 2 })}
    </View>
  );
}
