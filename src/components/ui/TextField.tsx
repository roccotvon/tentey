import type { ReactNode } from 'react';
import { StyleSheet, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { inputType } from '@/theme/tokens';

type Props = Omit<TextInputProps, 'style'> & {
  /** An icon or "@" before the text. */
  left?: ReactNode;
  /** A button after the text. */
  right?: ReactNode;
  /** The box: height, corner radius, background, border. The text always sits centred in it. */
  style?: StyleProp<ViewStyle>;
};

/**
 * A one-line text box. iOS draws a TextInput's text off-centre when the input itself has a fixed
 * height, so the box is a View that centres an input filling it.
 */
export function TextField({ left, right, style, placeholderTextColor, ...input }: Props) {
  const { colors } = useTheme();
  return (
    <View style={[styles.box, { backgroundColor: colors.surface }, style]}>
      {left}
      <TextInput
        placeholderTextColor={placeholderTextColor ?? colors.textTertiary}
        {...input}
        multiline={false}
        style={[inputType.body, styles.input, { color: colors.text }]}
      />
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 52, borderRadius: 14, borderCurve: 'continuous', paddingHorizontal: 16 },
  input: { flex: 1, height: '100%', paddingVertical: 0, paddingHorizontal: 0, textAlignVertical: 'center' },
});
