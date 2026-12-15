import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { color, radius, sans, space } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'quiet';
  disabled?: boolean;
  busy?: boolean;
};

/** Black for the one thing to do, quiet text for everything else. */
export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
  busy,
}: Props) {
  const [hover, setHover] = useState(false);
  const primary = kind === 'primary';
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => [
        styles.base,
        primary ? styles.primary : styles.quiet,
        !primary && hover && !off && styles.quietHover,
        { opacity: off ? 0.4 : pressed ? 0.7 : primary && hover ? 0.88 : 1 },
      ]}
    >
      <View style={styles.row}>
        {busy ? (
          <ActivityIndicator
            size="small"
            color={primary ? color.onAccent : color.text}
            style={styles.spinner}
          />
        ) : null}
        <Text
          style={[
            styles.label,
            { color: primary ? color.onAccent : color.text },
          ]}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    height: 36,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  primary: { backgroundColor: color.accent },
  quiet: { backgroundColor: 'transparent' },
  quietHover: { backgroundColor: color.surface2 },
  row: { flexDirection: 'row', alignItems: 'center' },
  spinner: { marginRight: space.sm },
  label: { ...sans('500'), fontSize: 13 },
});
