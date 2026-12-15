import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { StyleSheet, TextInput, View, type TextInputInstance, type TextInputKeyPressEvent } from 'react-native';

import { PressableScale, T } from '@/components/ui';
import { Heading, List, ListTodo, Type } from '@/components/ui/icons';
import { block } from '@/domain/blocks';
import type { Block, BlockType } from '@/domain/types';
import { useTheme } from '@/theme/ThemeProvider';
import { type as typeScale } from '@/theme/tokens';

import { Rich, SectionMark } from './Rich';
import { Checkbox, dueLabel } from './TodoRow';

/** What Return makes after each kind of line. */
const NEXT: Record<BlockType, BlockType> = { h: 'li', li: 'li', todo: 'todo', p: 'p' };

export type BlockEditorHandle = { focusFirst: () => void; setType: (type: BlockType) => void };

type Props = {
  blocks: Block[];
  onChange: (blocks: Block[]) => void;
  focused: string | null;
  onFocus: (id: string | null) => void;
  onToggle?: (b: Block) => void;
  placeholder?: string;
};

/**
 * The note body, like a notes app: each line is a heading, bullet, checkbox or text. Return makes a
 * new line of the same kind (Return on an empty bullet ends the list), Backspace on an empty line
 * turns it back to text and then joins it to the line above.
 */
export const BlockEditor = forwardRef<BlockEditorHandle, Props>(function BlockEditor({ blocks, onChange, focused, onFocus, onToggle, placeholder }, ref) {
  const { colors } = useTheme();
  const inputs = useRef<Record<string, TextInputInstance | null>>({});
  const pending = useRef<string | null>(null);

  useEffect(() => {
    const id = pending.current;
    if (id && inputs.current[id]) {
      inputs.current[id]?.focus();
      pending.current = null;
    }
  });

  const focusId = (id: string) => {
    pending.current = id;
    inputs.current[id]?.focus();
  };

  useImperativeHandle(ref, () => ({
    focusFirst: () => {
      if (blocks[0]) focusId(blocks[0].id);
      else {
        const b = block('p');
        onChange([b]);
        pending.current = b.id;
      }
    },
    setType: (type) => {
      if (!focused) return;
      onChange(blocks.map((b) => (b.id === focused ? { ...b, type: b.type === type ? 'p' : type, ...(type === 'todo' ? { done: b.done ?? false } : {}) } : b)));
    },
  }));

  const change = (b: Block, text: string) => {
    if (!text.includes('\n')) return onChange(blocks.map((x) => (x.id === b.id ? { ...x, text } : x)));
    const [first, ...rest] = text.split('\n');
    const i = blocks.findIndex((x) => x.id === b.id);
    // Return on an empty bullet or checkbox: leave the list.
    if (!first.trim() && !rest.join('').trim() && (b.type === 'li' || b.type === 'todo')) {
      return onChange(blocks.map((x) => (x.id === b.id ? { ...x, type: 'p', text: '' } : x)));
    }
    const added = rest.map((t) => block(NEXT[b.type], t, NEXT[b.type] === 'todo' ? { done: false } : {}));
    const next = [...blocks.slice(0, i), { ...b, text: first }, ...added, ...blocks.slice(i + 1)];
    onChange(next);
    if (added.length) pending.current = added[added.length - 1].id;
  };

  const key = (b: Block, e: TextInputKeyPressEvent) => {
    if (e.nativeEvent.key !== 'Backspace' || b.text !== '') return;
    if (b.type !== 'p') return onChange(blocks.map((x) => (x.id === b.id ? { ...x, type: 'p' } : x)));
    const i = blocks.findIndex((x) => x.id === b.id);
    if (i <= 0) return;
    const prev = blocks[i - 1];
    onChange(blocks.filter((x) => x.id !== b.id));
    focusId(prev.id);
  };

  return (
    <View style={{ gap: 2 }}>
      {blocks.map((b, i) => {
        const done = b.type === 'todo' && b.done;
        const style = [
          b.type === 'h' ? styles.h : styles.line,
          { color: done ? colors.textTertiary : colors.text },
          done && { textDecorationLine: 'line-through' as const },
        ];
        return (
          <View key={b.id} style={[styles.row, b.type === 'h' && i > 0 && { marginTop: 22, marginBottom: 2 }]}>
            {b.type === 'h' ? (
              <View style={styles.mark}>
                <SectionMark icon={b.icon} />
              </View>
            ) : b.type === 'li' ? (
              <View style={styles.gutter}>
                <View style={[styles.dot, { backgroundColor: colors.text }]} />
              </View>
            ) : b.type === 'todo' ? (
              <View style={[styles.gutter, { paddingTop: 4 }]}>
                <Checkbox done={b.done} label={b.text || 'To-do'} onPress={() => onToggle?.(b)} />
              </View>
            ) : null}
            <View style={{ flex: 1 }}>
              {/* Not being edited: the line is drawn with its bold words, and the (invisible) input on top still takes the tap. */}
              {focused !== b.id && b.text ? <Rich text={b.text} style={style} /> : null}
              <TextInput
                ref={(r) => {
                  inputs.current[b.id] = r;
                }}
                value={b.text}
                onChangeText={(t) => change(b, t)}
                onKeyPress={(e) => key(b, e)}
                onFocus={() => onFocus(b.id)}
                onBlur={() => focused === b.id && onFocus(null)}
                multiline
                scrollEnabled={false}
                placeholder={blocks.length === 1 && !b.text ? placeholder : b.type === 'h' ? 'Heading' : undefined}
                placeholderTextColor={colors.textTertiary}
                style={[style, focused !== b.id && b.text ? styles.ghost : null]}
                accessibilityLabel={b.type === 'h' ? 'Heading' : b.type === 'todo' ? 'To-do' : b.type === 'li' ? 'Bullet' : 'Text'}
              />
              {b.type === 'todo' && b.due ? (
                <T variant="caption" tone="tertiary" style={{ marginTop: -2, marginBottom: 4 }}>
                  Due {dueLabel(b.due)}
                </T>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
});

/** Formatting over the keyboard while a line is being edited. */
export function BlockToolbar({ current, onType, onDone }: { current?: BlockType; onType: (t: BlockType) => void; onDone: () => void }) {
  const { colors } = useTheme();
  const items: { type: BlockType; icon: typeof Heading; label: string }[] = [
    { type: 'h', icon: Heading, label: 'Heading' },
    { type: 'li', icon: List, label: 'Bullet' },
    { type: 'todo', icon: ListTodo, label: 'Checkbox' },
    { type: 'p', icon: Type, label: 'Text' },
  ];
  return (
    <View style={[styles.bar, { backgroundColor: colors.bg, borderTopColor: colors.border }]}>
      {items.map(({ type, icon: Icon, label }) => {
        const on = current === type;
        return (
          <PressableScale key={type} haptic="tick" onPress={() => onType(type)} accessibilityLabel={label} accessibilityState={{ selected: on }} style={[styles.tool, on && { backgroundColor: colors.surface2 }]}>
            <Icon size={19} color={on ? colors.text : colors.textSecondary} strokeWidth={1.8} />
          </PressableScale>
        );
      })}
      <View style={{ flex: 1 }} />
      <PressableScale haptic="tick" onPress={onDone} style={styles.done}>
        <T variant="subhead" weight="600">
          Done
        </T>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  gutter: { width: 26, paddingTop: 12 },
  dot: { width: 5, height: 5, borderRadius: 3, marginLeft: 4, marginTop: 1 },
  mark: { width: 36, paddingTop: 1 },
  h: { ...typeScale.proseHeading, paddingVertical: 2 },
  line: { ...typeScale.prose, paddingVertical: 1 },
  ghost: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth },
  tool: { width: 40, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  done: { paddingHorizontal: 12, paddingVertical: 8 },
});
