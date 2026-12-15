import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { NAV, type PaneId } from '../nav';
import { color, radius, sans, space, type } from '../theme';
import { Fade } from './Fade';

type Props = {
  open: boolean;
  onClose: () => void;
  onGo: (id: PaneId) => void;
  /** Bumped by the app's arrow keys while the box is open: -1 up, +1 down. */
  move: { n: number; dir: -1 | 1 };
};

/**
 * Ctrl+K / Cmd+K. For now it only finds places in the app; searching messages, docs and notes
 * comes with those screens.
 */
export function SearchBox({ open, onClose, onGo, move }: Props) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<TextInput>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? NAV.filter(
          n =>
            n.label.toLowerCase().includes(q) ||
            n.blurb.toLowerCase().includes(q),
        )
      : NAV;
  }, [query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setIndex(0);
      const t = setTimeout(() => input.current?.focus(), 30);
      return () => clearTimeout(t);
    }
    input.current?.blur();
  }, [open]);

  useEffect(() => {
    if (!open || !move.n) return;
    setIndex(i =>
      results.length ? (i + move.dir + results.length) % results.length : 0,
    );
    // Only a new key press should move the highlight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [move.n]);

  const go = (i: number) => {
    const hit = results[i];
    if (hit) onGo(hit.id);
  };

  return (
    <Fade visible={open} style={StyleSheet.absoluteFill}>
      <Pressable
        accessibilityLabel="Close search"
        style={styles.scrim}
        onPress={onClose}
      />
      <View style={styles.box} accessibilityViewIsModal>
        <TextInput
          ref={input}
          value={query}
          onChangeText={t => {
            setQuery(t);
            setIndex(0);
          }}
          onSubmitEditing={() => go(index)}
          onKeyPress={e => {
            if (e.nativeEvent.key === 'Escape') onClose();
          }}
          placeholder="Search Tentey"
          placeholderTextColor={color.textTertiary}
          selectionColor={color.text}
          autoCorrect={false}
          accessibilityLabel="Search"
          style={styles.input}
        />
        <View style={styles.rule} />
        {results.length ? (
          results.map((r, i) => (
            <Pressable
              key={r.id}
              accessibilityRole="button"
              accessibilityLabel={`Go to ${r.label}`}
              onPress={() => go(i)}
              onHoverIn={() => setIndex(i)}
              style={styles.result}
            >
              <Fade
                visible={i === index}
                style={[StyleSheet.absoluteFill, styles.resultOn]}
              >
                <View />
              </Fade>
              <Text style={styles.resultLabel}>{r.label}</Text>
              <Text style={[type.small, styles.resultBlurb]} numberOfLines={1}>
                {r.blurb}
              </Text>
            </Pressable>
          ))
        ) : (
          <Text style={[type.secondary, styles.empty]}>
            Nothing yet. Searching messages, docs and notes is coming.
          </Text>
        )}
        <Text style={[type.small, styles.footer]}>
          Enter to open, Esc to close
        </Text>
      </View>
    </Fade>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: color.scrim },
  box: {
    position: 'absolute',
    top: 96,
    alignSelf: 'center',
    width: 560,
    backgroundColor: color.bg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderStrong,
    paddingBottom: space.sm,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
  },
  input: {
    ...sans('400'),
    height: 52,
    paddingHorizontal: space.xl,
    fontSize: 16,
    color: color.text,
  },
  rule: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: color.border,
    marginBottom: space.sm,
  },
  result: {
    height: 40,
    marginHorizontal: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
  },
  resultOn: { backgroundColor: color.surface2, borderRadius: radius.sm },
  resultLabel: { ...sans('500'), fontSize: 14, color: color.text, width: 96 },
  resultBlurb: { flex: 1 },
  empty: { paddingHorizontal: space.xl, paddingVertical: space.md },
  footer: { paddingHorizontal: space.xl, paddingTop: space.sm },
});
