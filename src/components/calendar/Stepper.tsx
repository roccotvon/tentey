import { StyleSheet, View } from 'react-native';

import { IconButton, T } from '@/components/ui';
import { ChevronLeft, ChevronRight } from '@/components/ui/icons';
import { useTheme } from '@/theme/ThemeProvider';

export const LENGTHS = [15, 30, 45, 60, 90];
export const lengthLabel = (m: number) => (m < 60 ? `${m} min` : `${m / 60} hr`.replace('1.5 hr', '1½ hr'));

/** A labelled value with earlier/later arrows, for picking a day or a time. */
export function Stepper({ label, value, onPrev, onNext }: { label: string; value: string; onPrev: () => void; onNext: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.stepper, { backgroundColor: colors.surface }]}>
      <T variant="footnote" tone="secondary" style={{ width: 54 }}>
        {label}
      </T>
      <IconButton icon={ChevronLeft} label={`Earlier ${label}`} variant="plain" size={34} onPress={onPrev} />
      <T variant="callout" weight="500" align="center" style={{ flex: 1 }}>
        {value}
      </T>
      <IconButton icon={ChevronRight} label={`Later ${label}`} variant="plain" size={34} onPress={onNext} />
    </View>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 14, paddingLeft: 16, paddingRight: 6 },
});
