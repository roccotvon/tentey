import React, { forwardRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';

import { color, radius, sans, space, type } from '../theme';

type Props = TextInputProps & { label: string };

export const Field = forwardRef<TextInput, Props>(function LabelledInput(
  { label, style, ...rest },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.wrap}>
      <Text style={[type.label, styles.label]}>{label}</Text>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        placeholderTextColor={color.textTertiary}
        selectionColor={color.text}
        cursorColor={color.text}
        {...rest}
        onFocus={e => {
          setFocused(true);
          rest.onFocus?.(e);
        }}
        onBlur={e => {
          setFocused(false);
          rest.onBlur?.(e);
        }}
        style={[styles.input, focused && styles.inputFocused, style]}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { marginBottom: space.lg },
  label: { marginBottom: space.sm },
  input: {
    ...sans('400'),
    height: 40,
    paddingHorizontal: space.md,
    fontSize: 14,
    color: color.text,
    backgroundColor: color.bg,
    borderWidth: 1,
    borderColor: color.borderStrong,
    borderRadius: radius.md,
  },
  inputFocused: { borderColor: color.text },
});
