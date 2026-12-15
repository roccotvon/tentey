import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../components/Button';
import type { NavItem } from '../nav';
import { color, space, type } from '../theme';

type Props = { item: NavItem; signedIn: boolean; onSignIn: () => void };

/** Home, Chats, Docs, Notes, Ask and Schedule until each gets its real screen. */
export function PlaceholderPane({ item, signedIn, onSignIn }: Props) {
  return (
    <View style={styles.pane}>
      <Text style={type.pageTitle} accessibilityRole="header">
        {item.label}
      </Text>
      <Text style={[type.secondary, styles.blurb]}>{item.blurb}</Text>
      <View style={styles.rule} />
      {signedIn ? (
        <Text style={type.small}>Coming to the desktop app soon.</Text>
      ) : (
        <View>
          <Text style={[type.secondary, styles.gap]}>
            Sign in to see yours.
          </Text>
          <Button label="Sign in" onPress={onSignIn} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pane: {
    flex: 1,
    paddingHorizontal: space.huge,
    paddingTop: space.huge,
    maxWidth: 760,
  },
  blurb: { marginTop: space.sm },
  rule: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: color.border,
    marginVertical: space.xxl,
  },
  gap: { marginBottom: space.md },
});
