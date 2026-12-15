import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { NAV, type PaneId } from '../nav';
import { color, radius, sans, serif, space } from '../theme';
import { Fade } from './Fade';

export const MOD = Platform.OS === 'macos' ? '⌘' : 'Ctrl';

type Props = {
  selected: PaneId;
  onSelect: (id: PaneId) => void;
  onSearch: () => void;
  email: string | null;
};

export function Sidebar({ selected, onSelect, onSearch, email }: Props) {
  return (
    <View style={styles.sidebar} accessibilityRole="menu">
      <Text style={styles.brand} accessibilityRole="header">
        Tentey
      </Text>

      <Row
        label="Search"
        hint={`${MOD} K`}
        selected={false}
        onPress={onSearch}
      />
      <View style={styles.gap} />

      {NAV.map(item => (
        <Row
          key={item.id}
          label={item.label}
          hint={`${MOD} ${item.shortcut}`}
          selected={selected === item.id}
          onPress={() => onSelect(item.id)}
        />
      ))}

      <View style={styles.flex} />

      <Row
        label={email ?? 'Sign in'}
        hint={email ? 'Account' : undefined}
        selected={selected === 'account'}
        onPress={() => onSelect('account')}
      />
    </View>
  );
}

function Row({
  label,
  hint,
  selected,
  onPress,
}: {
  label: string;
  hint?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={styles.row}
    >
      {/* Both backgrounds fade; nothing in the row moves. */}
      <Fade
        visible={hover && !selected}
        style={[StyleSheet.absoluteFill, styles.hoverBg]}
      >
        <View />
      </Fade>
      <Fade
        visible={selected}
        style={[StyleSheet.absoluteFill, styles.selectedBg]}
      >
        <View />
      </Fade>
      <Text
        numberOfLines={1}
        style={[styles.label, selected ? styles.labelOn : null]}
      >
        {label}
      </Text>
      {hint ? (
        <Fade visible={hover || selected}>
          <Text style={styles.hint}>{hint}</Text>
        </Fade>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    width: 232,
    backgroundColor: color.sidebar,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: color.border,
    paddingHorizontal: space.md,
    paddingTop: space.xxl,
    paddingBottom: space.md,
  },
  brand: {
    ...serif,
    fontSize: 28,
    lineHeight: 32,
    color: color.text,
    paddingHorizontal: space.sm,
    marginBottom: space.xl,
  },
  gap: { height: space.md },
  flex: { flex: 1 },
  row: {
    height: 32,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  hoverBg: { backgroundColor: color.surface2, borderRadius: radius.sm },
  selectedBg: { backgroundColor: color.surface3, borderRadius: radius.sm },
  label: { ...sans('400'), flex: 1, fontSize: 14, color: color.textSecondary },
  labelOn: { ...sans('500'), color: color.text },
  hint: {
    ...sans('400'),
    fontSize: 11,
    color: color.textTertiary,
    marginLeft: space.sm,
  },
});
