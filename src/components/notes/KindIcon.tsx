import { createElement } from 'react';
import { View } from 'react-native';

import { BookOpen, FileText, Lightbulb, MessageCircle, PenLine, Phone, Users, type LucideIcon } from '@/components/ui/icons';
import type { Note, NoteKind } from '@/domain/types';
import { useTheme } from '@/theme/ThemeProvider';

const ICON: Record<NoteKind, LucideIcon> = {
  meeting: Users,
  class: BookOpen,
  convo: MessageCircle,
  thought: Lightbulb,
  call: Phone,
  other: FileText,
};

export const kindIcon = (n: Pick<Note, 'kind' | 'source'>): LucideIcon => (n.source === 'written' ? PenLine : ICON[n.kind] ?? FileText);

/** A note's kind as a small line icon in a soft square: a meeting, a call, a class, a note you wrote. */
export function KindIcon({ note, size = 32 }: { note: Pick<Note, 'kind' | 'source'>; size?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, borderCurve: 'continuous', backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' }}>
      {createElement(kindIcon(note), { size: Math.round(size * 0.5), color: colors.textSecondary, strokeWidth: 1.7 })}
    </View>
  );
}
