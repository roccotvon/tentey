import { createElement } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';

import { T, type TProps } from '@/components/ui/Text';
import {
  Banknote,
  BookOpen,
  CalendarClock,
  ChartColumn,
  CircleCheck,
  CircleHelp,
  Hash,
  Lightbulb,
  ListTodo,
  Target,
  TriangleAlert,
  Users,
  type LucideIcon,
} from '@/components/ui/icons';
import { runs } from '@/domain/blocks';
import type { SectionIcon } from '@/domain/types';
import { useTheme } from '@/theme/ThemeProvider';

/** Text with **bold** runs drawn bold (semibold serif in note bodies, semibold sans elsewhere). */
export function Rich({ text, style, ...rest }: { text: string; style?: StyleProp<TextStyle> } & Omit<TProps, 'children' | 'style'>) {
  return (
    <T {...rest} style={style}>
      {runs(text).map((r, i) =>
        r.bold ? (
          // Only the look carries over (line limits on a nested run break it onto its own line on web).
          // The weight goes last: a passed style (like the editor's line style) carries its own 400.
          <T key={i} variant={rest.variant} tone={rest.tone} style={[style, styles.bold]}>
            {r.text}
          </T>
        ) : (
          r.text
        ),
      )}
    </T>
  );
}

const ICONS: Record<SectionIcon, LucideIcon> = {
  decision: CircleCheck,
  action: ListTodo,
  numbers: ChartColumn,
  money: Banknote,
  timeline: CalendarClock,
  people: Users,
  idea: Lightbulb,
  question: CircleHelp,
  risk: TriangleAlert,
  learning: BookOpen,
  goal: Target,
  topic: Hash,
};

/** A section's icon in a small soft square, at the start of its heading. */
export function SectionMark({ icon, size = 26 }: { icon?: SectionIcon; size?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, borderCurve: 'continuous', backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
      {createElement(ICONS[icon ?? 'topic'] ?? Hash, { size: Math.round(size * 0.56), color: colors.text, strokeWidth: 1.8 })}
    </View>
  );
}

const styles = StyleSheet.create({ bold: { fontWeight: '600' } });
