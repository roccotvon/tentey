import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { X } from './icons';
import { IconButton } from './IconButton';
import { T } from './Text';

const leave = () => (router.canGoBack() ? router.back() : router.replace('/home'));

/**
 * A screen's title: serif, left-aligned, with optional actions on the right and a quiet line under it.
 * `close` (sheets): a round X at the end, so there's always a visible way out, not only the swipe.
 */
export function PageHeader({ title, sub, right, close }: { title: string; sub?: string; right?: ReactNode; close?: boolean | (() => void) }) {
  return (
    <View style={styles.wrap}>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="serifTitle" accessibilityRole="header" numberOfLines={1}>
          {title}
        </T>
        {sub ? (
          <T variant="footnote" tone="secondary">
            {sub}
          </T>
        ) : null}
      </View>
      {right || close ? (
        <View style={styles.right}>
          {right}
          {close ? <IconButton icon={X} label="Close" onPress={typeof close === 'function' ? close : leave} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Small uppercase label over a group ("TODAY · 14 DECEMBER"). */
export function SectionLabel({ children, right }: { children: string; right?: ReactNode }) {
  return (
    <View style={styles.label}>
      <T variant="overline" tone="tertiary" style={{ flex: 1 }}>
        {children}
      </T>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  // The title sits at the same height whether or not there are buttons beside it, so it never moves when they appear.
  wrap: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  label: { flexDirection: 'row', alignItems: 'center', minHeight: 20 },
});
