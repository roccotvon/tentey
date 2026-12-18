import { Image } from 'expo-image';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, InputAccessoryView, Linking, Platform, Pressable, StyleSheet, TextInput, View, type TextInputKeyPressEvent, type TextInputSelectionChangeEvent } from 'react-native';

import { PressableScale, T } from '@/components/ui';
import { Check } from '@/components/ui/icons';
import { uid } from '@/lib/id';
import { editBlockText, editTableCell, editTitle, joinBlock, mapOffset, parseInline, removeBlock, setBlock, splitBlock, type LiveBlock, type LivePage, type Run } from '@/lib/live/model';
import type { LiveDoc, LivePeer } from '@/services/liveDocs';
import { useTheme } from '@/theme/ThemeProvider';
import { fontFor } from '@/theme/fonts';
import { inputType, radius, space, type } from '@/theme/tokens';

/**
 * A live team page on the phone. Every block reads as formatted text with teammates' cursors and
 * selections drawn in their colours; tap one to type in it. Return starts a new block, Backspace at
 * the start joins it to the one before, and the bar over the keyboard changes the block's kind.
 */

const ACCESSORY = 'live-page-bar';
const plainOf = (b: LiveBlock) => (b.type === 'code' ? b.text : parseInline(b.text).map((r) => r.t).join(''));
const runsOf = (b: LiveBlock): Run[] => (b.type === 'code' ? [{ t: b.text, c: true }] : parseInline(b.text));
const NO_TEXT = new Set(['divider', 'image', 'table']);
/** A name shows by a cursor while it moves, and fades a few seconds after. */
const QUIET_MS = 3500;

type Mark = { from: number; to: number; color: string; name: string; loud: boolean };

export function LivePageEditor({ live, page, header }: { live: LiveDoc; page: LivePage; header: ReactNode }) {
  const { colors } = useTheme();
  const [focus, setFocus] = useState<{ id: string; at?: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const doc = live.session?.doc ?? null;

  // Names by cursors fade: redraw now and then while anyone's here.
  useEffect(() => {
    if (!live.peers.length) return;
    const t = setInterval(() => setNow(Date.now()), 1500);
    return () => clearInterval(t);
  }, [live.peers.length]);

  const marks = useMemo(() => {
    const out = new Map<string, Mark[]>();
    for (const p of live.peers) {
      const c = p.caret;
      if (!c || 'r' in c || c.cell) continue;
      const list = out.get(c.block) ?? [];
      list.push({ from: c.from, to: c.to, color: p.color, name: p.name, loud: now - p.moved < QUIET_MS });
      out.set(c.block, list);
    }
    return out;
  }, [live.peers, now]);

  const ol = useMemo(() => {
    const n = new Map<string, number>();
    let k = 0;
    for (const b of page.blocks) {
      k = b.type === 'ol' ? k + 1 : 0;
      if (k) n.set(b.id, k);
    }
    return n;
  }, [page.blocks]);

  const act = (fn: () => void) => {
    if (!doc || live.status === 'gone') return;
    fn();
    live.changed();
  };

  const focusedBlock = focus ? page.blocks.find((b) => b.id === focus.id) : undefined;
  const setType = (t: string) =>
    focusedBlock &&
    act(() => doc && setBlock(doc, focusedBlock.id, { type: focusedBlock.type === t ? 'p' : t, ...(t === 'todo' ? { done: !!focusedBlock.done } : {}) }, null));

  return (
    <>
      <FlatList
        data={page.blocks}
        keyExtractor={(b) => b.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingHorizontal: space.gutter + 2, paddingBottom: 160 }}
        ListHeaderComponent={
          <View style={{ gap: 14, paddingBottom: 10 }}>
            {header}
            <TitleInput live={live} title={page.title} />
          </View>
        }
        initialNumToRender={40}
        windowSize={11}
        renderItem={({ item: b }) => (
          <BlockRow
            block={b}
            number={ol.get(b.id)}
            marks={marks.get(b.id)}
            peersHere={live.peers.filter((p) => p.caret && !('r' in p.caret) && p.caret.block === b.id)}
            focused={focus?.id === b.id}
            at={focus?.id === b.id ? focus.at : undefined}
            canEdit={!!doc && live.status !== 'gone'}
            onFocus={(at) => setFocus({ id: b.id, at })}
            onBlur={() => {
              setFocus((f) => (f?.id === b.id ? null : f));
              live.setCaret(null);
            }}
            onCaret={(from, to, cell) => live.setCaret({ block: b.id, from, to, ...(cell ? { cell } : {}) })}
            onText={(plain) => act(() => doc && editBlockText(doc, b.id, plain, null))}
            onCell={(r, c, plain) => act(() => doc && editTableCell(doc, b.id, r, c, plain, null))}
            onToggle={() => act(() => doc && setBlock(doc, b.id, { done: !b.done }, null))}
            onSplit={(at) => {
              const id = uid('b');
              const next = b.type === 'li' || b.type === 'ol' || b.type === 'todo' ? (plainOf(b) || at ? b.type : 'p') : 'p';
              // Return on an empty list item ends the list instead.
              if ((b.type === 'li' || b.type === 'ol' || b.type === 'todo') && !plainOf(b)) return act(() => doc && setBlock(doc, b.id, { type: 'p' }, null));
              act(() => doc && splitBlock(doc, b.id, at, id, next, null));
              setFocus({ id, at: 0 });
            }}
            onJoin={() => {
              if (b.type !== 'p') return act(() => doc && setBlock(doc, b.id, { type: 'p' }, null));
              let to: { id: string; at: number } | null = null;
              act(() => {
                if (doc) to = joinBlock(doc, b.id, null);
              });
              if (to) setFocus(to);
            }}
          />
        )}
        ListFooterComponent={
          live.status !== 'gone' && doc ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add a line"
              style={{ minHeight: 120 }}
              onPress={() => {
                const last = page.blocks[page.blocks.length - 1];
                if (last && !NO_TEXT.has(last.type) && !plainOf(last)) return setFocus({ id: last.id, at: 0 });
                if (!last) return;
                const id = uid('b');
                act(() => doc && splitBlock(doc, last.id, plainOf(last).length, id, 'p', null));
                setFocus({ id, at: 0 });
              }}
            />
          ) : undefined
        }
      />
      {Platform.OS === 'ios' && (
        <InputAccessoryView nativeID={ACCESSORY}>
          <View style={[styles.bar, { backgroundColor: colors.bgElevated, borderTopColor: colors.border }]}>
            {(
              [
                ['p', 'Text'],
                ['h2', 'Heading'],
                ['li', 'List'],
                ['todo', 'To-do'],
              ] as const
            ).map(([t, label]) => (
              <PressableScale key={t} onPress={() => setType(t)} style={[styles.barBtn, focusedBlock?.type === t && { backgroundColor: colors.surface2 }]} accessibilityLabel={label}>
                <T variant="subhead">{label}</T>
              </PressableScale>
            ))}
            <PressableScale onPress={() => live.undo(false)} style={[styles.barBtn, { marginLeft: 'auto' }]} accessibilityLabel="Undo">
              <T variant="subhead" tone="secondary">
                Undo
              </T>
            </PressableScale>
            {focusedBlock && plainOf(focusedBlock) === '' && page.blocks.length > 1 && (
              <PressableScale onPress={() => act(() => doc && removeBlock(doc, focusedBlock.id, null))} style={styles.barBtn} accessibilityLabel="Delete this line">
                <T variant="subhead" tone="secondary">
                  Delete
                </T>
              </PressableScale>
            )}
          </View>
        </InputAccessoryView>
      )}
    </>
  );
}

/* ---------- the title ---------- */

function TitleInput({ live, title }: { live: LiveDoc; title: string }) {
  const { colors } = useTheme();
  const sel = useRef({ start: title.length, end: title.length });
  const typed = useRef(title);
  const [forced, setForced] = useState<{ start: number; end: number } | undefined>();
  // Someone else renamed it while you're in it: keep your caret where it was in the words.
  useEffect(() => {
    if (title === typed.current) return;
    const s = { start: mapOffset(sel.current.start, typed.current, title), end: mapOffset(sel.current.end, typed.current, title) };
    typed.current = title;
    sel.current = s;
    setForced(s);
  }, [title]);
  const editable = !!live.session && live.status !== 'gone';
  return (
    <TextInput
      value={title}
      editable={editable}
      placeholder="Untitled"
      placeholderTextColor={colors.textTertiary}
      multiline
      scrollEnabled={false}
      selection={forced}
      style={[{ ...type.serifTitle, lineHeight: undefined, color: colors.text, padding: 0 }]}
      onChangeText={(t) => {
        const clean = t.replace(/\n/g, ' ');
        typed.current = clean;
        if (live.session) {
          editTitle(live.session.doc, clean, null);
          live.changed();
        }
      }}
      onSelectionChange={(e) => {
        sel.current = e.nativeEvent.selection;
        setForced(undefined);
        live.setCaret({ block: '#title', from: sel.current.start, to: sel.current.end });
      }}
      onBlur={() => live.setCaret(null)}
      accessibilityLabel="Title"
    />
  );
}

/* ---------- one block ---------- */

type RowProps = {
  block: LiveBlock;
  number?: number;
  marks?: Mark[];
  peersHere: LivePeer[];
  focused: boolean;
  at?: number;
  canEdit: boolean;
  onFocus: (at?: number) => void;
  onBlur: () => void;
  onCaret: (from: number, to: number, cell?: [number, number]) => void;
  onText: (plain: string) => void;
  onCell: (r: number, c: number, plain: string) => void;
  onToggle: () => void;
  onSplit: (at: number) => void;
  onJoin: () => void;
};

const BlockRow = memo(function BlockRow(p: RowProps) {
  const { colors } = useTheme();
  const b = p.block;
  const indent = (b.indent ?? 0) * 18;

  if (b.type === 'divider') return <View style={[styles.divider, { backgroundColor: colors.border }]} />;
  if (b.type === 'image') {
    return b.src ? <Image source={{ uri: b.src }} style={[styles.image, { backgroundColor: colors.surface }]} contentFit="contain" accessibilityLabel="Picture" /> : null;
  }
  if (b.type === 'table') return <Table block={b} canEdit={p.canEdit} onCell={p.onCell} onCaret={p.onCaret} onBlur={p.onBlur} />;

  const lead =
    b.type === 'li' ? (
      <T style={[styles.lead, textStyleFor(b.type)]} tone="secondary">
        •
      </T>
    ) : b.type === 'ol' ? (
      <T style={[styles.lead, textStyleFor(b.type)]} tone="secondary">
        {p.number ?? 1}.
      </T>
    ) : b.type === 'todo' ? (
      <Pressable onPress={p.canEdit ? p.onToggle : undefined} hitSlop={10} accessibilityRole="checkbox" accessibilityState={{ checked: !!b.done }} style={[styles.box, { borderColor: b.done ? colors.text : colors.borderStrong, backgroundColor: b.done ? colors.text : 'transparent' }]}>
        {b.done ? <Check size={13} color={colors.bg} strokeWidth={3} /> : null}
      </Pressable>
    ) : null;

  const frame =
    b.type === 'callout'
      ? { backgroundColor: colors.surface, borderRadius: radius.sm, padding: 12, marginVertical: 4 }
      : b.type === 'quote'
        ? { borderLeftWidth: 3, borderLeftColor: colors.borderStrong, paddingLeft: 12 }
        : b.type === 'code'
          ? { backgroundColor: colors.surface, borderRadius: radius.xs, padding: 10, marginVertical: 4 }
          : null;

  return (
    <View style={[styles.row, { marginLeft: indent, marginTop: /^h[123]$/.test(b.type) ? 14 : 0 }, frame]}>
      {lead}
      <View style={{ flex: 1 }}>
        {p.focused && p.peersHere.length > 0 && (
          <View style={styles.hereRow}>
            {p.peersHere.map((x) => (
              <View key={x.key} style={[styles.flag, { backgroundColor: x.color }]}>
                <T variant="caption" style={styles.flagText}>
                  {x.name}
                </T>
              </View>
            ))}
          </View>
        )}
        {p.focused && p.canEdit ? <Editing {...p} /> : <Reading block={b} marks={p.marks} canEdit={p.canEdit} onFocus={p.onFocus} />}
      </View>
    </View>
  );
});

function textStyleFor(t: string) {
  if (t === 'h1') return { ...type.title1 };
  if (t === 'h2') return { ...type.title2 };
  if (t === 'h3') return { ...type.title3 };
  if (t === 'code') return { ...type.mono, fontSize: 14, lineHeight: 20 };
  return { fontSize: 16.5, lineHeight: 25, letterSpacing: -0.2, fontFamily: fontFor('400') };
}

/** A block as formatted text, with teammates' selections shaded and their cursors drawn. */
function Reading({ block: b, marks, canEdit, onFocus }: { block: LiveBlock; marks?: Mark[]; canEdit: boolean; onFocus: (at?: number) => void }) {
  const { colors } = useTheme();
  const runs = runsOf(b);
  const total = runs.reduce((n, r) => n + r.t.length, 0);
  const base = textStyleFor(b.type);
  const done = b.type === 'todo' && b.done;
  // Cut the text wherever a style or someone's selection starts or ends.
  const cuts = new Set<number>([0, total]);
  let k = 0;
  for (const r of runs) {
    cuts.add(k);
    k += r.t.length;
  }
  for (const m of marks ?? []) {
    cuts.add(Math.min(m.from, total));
    cuts.add(Math.min(m.to, total));
  }
  const points = [...cuts].sort((x, y) => x - y);
  const pieces: ReactNode[] = [];
  const caretsAt = (i: number) => (marks ?? []).filter((m) => Math.min(m.to, total) === i);
  const drawCarets = (i: number) =>
    caretsAt(i).forEach((m, j) =>
      pieces.push(
        <T key={`c${i}-${j}`} style={{ color: m.color, fontWeight: '700' }}>
          {' |'}
          {m.loud ? (
            <T variant="caption" style={{ color: m.color }}>
              {m.name}
            </T>
          ) : null}
          {' '}
        </T>,
      ),
    );
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const z = points[i + 1]!;
    drawCarets(a);
    if (z <= a) continue;
    let off = 0;
    const r = runs.find((x) => {
      const hit = a >= off && a < off + x.t.length;
      off += x.t.length;
      return hit;
    });
    const start = runs.slice(0, runs.indexOf(r!)).reduce((n, x) => n + x.t.length, 0);
    const text = r ? r.t.slice(a - start, z - start) : '';
    const shade = (marks ?? []).find((m) => m.from < m.to && a >= m.from && z <= m.to);
    pieces.push(
      <T
        key={`t${a}`}
        weight={r?.b ? '600' : undefined}
        onPress={r?.a ? () => void Linking.openURL(r.a!) : undefined}
        style={[
          r?.i && { fontStyle: 'italic' },
          (r?.u || r?.a) && { textDecorationLine: r?.s ? 'underline line-through' : 'underline' },
          r?.s && !r?.u && !r?.a && { textDecorationLine: 'line-through' },
          r?.c && b.type !== 'code' && { fontFamily: fontFor('400', true), fontSize: 14.5, backgroundColor: colors.surface },
          shade && { backgroundColor: `${shade.color}33` },
        ]}
      >
        {text}
      </T>,
    );
  }
  drawCarets(total);
  return (
    <Pressable onPress={canEdit ? () => onFocus(total) : undefined} accessibilityRole={canEdit ? 'button' : 'text'} accessibilityHint={canEdit ? 'Edit' : undefined}>
      <T style={[base, done && { color: colors.textTertiary, textDecorationLine: 'line-through' }]} tone="primary">
        {pieces.length ? pieces : ' '}
      </T>
    </Pressable>
  );
}

/** The block you're in: plain text you type into; its styles stay on the words you don't touch. */
function Editing(p: RowProps) {
  const { colors } = useTheme();
  const b = p.block;
  const plain = plainOf(b);
  const typed = useRef(plain);
  const sel = useRef({ start: p.at ?? plain.length, end: p.at ?? plain.length });
  const [forced, setForced] = useState<{ start: number; end: number } | undefined>(sel.current);

  // Someone else changed this block while you're in it: keep your caret on the same words.
  useEffect(() => {
    if (plain === typed.current) return;
    const s = { start: mapOffset(sel.current.start, typed.current, plain), end: mapOffset(sel.current.end, typed.current, plain) };
    typed.current = plain;
    sel.current = s;
    setForced(s);
  }, [plain]);

  const onChange = (t: string) => {
    const was = typed.current;
    // Return (one new line typed where there wasn't one) starts a new block, except in code.
    if (b.type !== 'code' && t.length === was.length + 1) {
      let i = 0;
      while (i < was.length && was[i] === t[i]) i++;
      if (t[i] === '\n' && t.slice(i + 1) === was.slice(i)) {
        p.onSplit(i);
        return;
      }
    }
    typed.current = t;
    p.onText(t);
  };
  const onKey = (e: TextInputKeyPressEvent) => {
    if (e.nativeEvent.key === 'Backspace' && sel.current.start === 0 && sel.current.end === 0) p.onJoin();
  };
  const onSel = (e: TextInputSelectionChangeEvent) => {
    sel.current = e.nativeEvent.selection;
    setForced(undefined);
    p.onCaret(sel.current.start, sel.current.end);
  };
  const base = textStyleFor(b.type);
  const { lineHeight: _l, ...face } = base as { lineHeight?: number };
  return (
    <TextInput
      autoFocus
      multiline
      scrollEnabled={false}
      value={plain}
      selection={forced}
      onChangeText={onChange}
      onKeyPress={onKey}
      onSelectionChange={onSel}
      onBlur={p.onBlur}
      inputAccessoryViewID={ACCESSORY}
      style={[face, { color: colors.text, padding: 0, paddingTop: 2, minHeight: 25 }]}
      accessibilityLabel="Line"
    />
  );
}

/* ---------- tables ---------- */

function Table({ block, canEdit, onCell, onCaret, onBlur }: { block: LiveBlock; canEdit: boolean; onCell: (r: number, c: number, plain: string) => void; onCaret: (from: number, to: number, cell: [number, number]) => void; onBlur: () => void }) {
  const { colors } = useTheme();
  const [on, setOn] = useState<[number, number] | null>(null);
  const rows = block.rows ?? [['']];
  return (
    <View style={[styles.table, { borderColor: colors.border }]}>
      {rows.map((row, r) => (
        <View key={r} style={[styles.tr, r > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }, r === 0 && { backgroundColor: colors.surface }]}>
          {row.map((cell, c) =>
            on && on[0] === r && on[1] === c && canEdit ? (
              <TextInput
                key={c}
                autoFocus
                multiline
                scrollEnabled={false}
                value={cell}
                onChangeText={(t) => onCell(r, c, t)}
                onSelectionChange={(e) => onCaret(e.nativeEvent.selection.start, e.nativeEvent.selection.end, [r, c])}
                onBlur={() => {
                  setOn(null);
                  onBlur();
                }}
                style={[styles.td, inputType.callout, { color: colors.text }]}
              />
            ) : (
              <Pressable key={c} style={styles.td} onPress={canEdit ? () => setOn([r, c]) : undefined}>
                <T variant="callout" weight={r === 0 ? '600' : undefined}>
                  {cell}
                </T>
              </Pressable>
            ),
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 3 },
  lead: { width: 22 },
  box: { width: 19, height: 19, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', marginTop: 3, marginRight: 9 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 14 },
  image: { width: '100%', height: 220, borderRadius: radius.sm, marginVertical: 6 },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.xs, overflow: 'hidden', marginVertical: 6 },
  tr: { flexDirection: 'row' },
  td: { flex: 1, paddingHorizontal: 8, paddingVertical: 6, minHeight: 32 },
  hereRow: { flexDirection: 'row', gap: 6, marginBottom: 3 },
  flag: { borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 1 },
  flagText: { color: '#fff', fontSize: 11 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth },
  barBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: radius.xs },
});
