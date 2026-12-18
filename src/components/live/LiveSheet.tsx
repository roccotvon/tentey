import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { T } from '@/components/ui';
import { autoFormat, cellRef, colName, computeAll, formatValue, parseInput, parseRef, type NumFmt } from '@/lib/live/formula';
import { editTitle, setCell, type LiveCell, type LiveSheet } from '@/lib/live/model';
import type { LiveDoc } from '@/services/liveDocs';
import { useTheme } from '@/theme/ThemeProvider';
import { inputType, radius, space, type } from '@/theme/tokens';

/**
 * A live team sheet on the phone: the cells as they show on the desktop (formulas worked out),
 * teammates' selected cells outlined in their colours, and a bar to change the cell you tap.
 */

const ROW_H = 34;
const HEAD_W = 40;
const DEFAULT_W = 96;
const QUIET_MS = 3500;

const fmtOf = (cell: LiveCell): NumFmt | undefined => {
  const f = cell.f as NumFmt | undefined;
  return f ?? (cell.v.startsWith('=') ? autoFormat(cell.v) : (parseInput(cell.v).f ?? autoFormat(cell.v)));
};
const rawOf = (cell?: LiveCell) => (cell?.f === 'text' && cell.v && !cell.v.startsWith('=') && !cell.v.startsWith("'") ? `'${cell.v}` : cell?.v);

export function LiveSheetEditor({ live, sheet, header }: { live: LiveDoc; sheet: LiveSheet; header: ReactNode }) {
  const { colors } = useTheme();
  const doc = live.session?.doc ?? null;
  const canEdit = !!doc && live.status !== 'gone';
  const [sel, setSel] = useState<{ r: number; c: number } | null>(null);
  const [draft, setDraft] = useState('');
  const [now, setNow] = useState(Date.now());
  const editing = useRef(false);

  useEffect(() => {
    if (!live.peers.length) return;
    const t = setInterval(() => setNow(Date.now()), 1500);
    return () => clearInterval(t);
  }, [live.peers.length]);

  // As much of the sheet as has something in it, and a little more to type into.
  const { rows, cols } = useMemo(() => {
    let r = 0;
    let c = 0;
    for (const k of Object.keys(sheet.cells)) {
      const p = parseRef(k);
      if (p) {
        r = Math.max(r, p.r + 1);
        c = Math.max(c, p.c + 1);
      }
    }
    return { rows: Math.min(Math.max(r + 10, 30), sheet.rows || 100), cols: Math.min(Math.max(c + 2, 6), sheet.cols || 26) };
  }, [sheet.cells, sheet.rows, sheet.cols]);

  const raw = useCallback((r: number, c: number) => rawOf(sheet.cells[cellRef(r, c)]), [sheet.cells]);
  const value = useMemo(() => computeAll(raw, { rows: Math.max(sheet.rows, 1), cols: Math.max(sheet.cols, 1) }), [raw, sheet.rows, sheet.cols]);
  const width = (c: number) => Math.round((sheet.widths[c] ?? DEFAULT_W) * 0.9);
  const totalW = HEAD_W + Array.from({ length: cols }, (_, c) => width(c)).reduce((a, b) => a + b, 0);

  const selected = sel ? sheet.cells[cellRef(sel.r, sel.c)] : undefined;
  // The cell you're on changed under you (someone else typed in it): show theirs unless you're typing.
  useEffect(() => {
    if (!editing.current) setDraft(selected?.v ?? '');
  }, [selected?.v]);

  const pick = (r: number, c: number) => {
    editing.current = false;
    setSel({ r, c });
    setDraft(sheet.cells[cellRef(r, c)]?.v ?? '');
    live.setCaret({ r, c, r2: r, c2: c });
  };
  const commit = () => {
    if (!sel || !doc) return;
    editing.current = false;
    const ref = cellRef(sel.r, sel.c);
    const was = sheet.cells[ref];
    if ((was?.v ?? '') === draft) return;
    setCell(doc, ref, draft || (was && Object.keys(was).length > 1) ? { ...(was ?? {}), v: draft } : null, null);
    live.changed();
  };

  const peers = live.peers.flatMap((p) => {
    const c = p.caret;
    if (!c || !('r' in c)) return [];
    return [{ key: p.key, name: p.name, color: p.color, loud: now - p.moved < QUIET_MS, r0: Math.min(c.r, c.r2), r1: Math.max(c.r, c.r2), c0: Math.min(c.c, c.c2), c1: Math.max(c.c, c.c2) }];
  });

  const renderRow = (r: number) => (
    <View style={[styles.tr, { height: ROW_H, borderBottomColor: colors.border }]}>
      <View style={[styles.head, { width: HEAD_W, backgroundColor: colors.surface, borderRightColor: colors.border }]}>
        <T variant="caption" tone="tertiary">
          {r + 1}
        </T>
      </View>
      {Array.from({ length: cols }, (_, c) => {
        const cell = sheet.cells[cellRef(r, c)];
        const text = cell?.v ? formatValue(value(r, c), fmtOf(cell), cell.d as number | undefined) : '';
        const v = value(r, c);
        const align = cell?.a === 'c' ? 'center' : cell?.a === 'r' || (cell?.a === undefined && typeof v === 'number') ? 'right' : 'left';
        const on = sel?.r === r && sel?.c === c;
        const peer = peers.find((p) => r >= p.r0 && r <= p.r1 && c >= p.c0 && c <= p.c1);
        const flag = peers.find((p) => p.loud && p.r0 === r && p.c0 === c);
        return (
          <Pressable
            key={c}
            onPress={() => pick(r, c)}
            accessibilityLabel={`${cellRef(r, c)} ${text}`}
            style={[
              styles.td,
              { width: width(c), borderRightColor: colors.border, backgroundColor: typeof cell?.bg === 'string' ? cell.bg : undefined },
              peer && { borderColor: peer.color, borderWidth: 2 },
              on && { borderColor: colors.text, borderWidth: 2 },
            ]}
          >
            <T
              variant="callout"
              numberOfLines={1}
              weight={cell?.b ? '600' : undefined}
              style={[{ textAlign: align }, cell?.i ? { fontStyle: 'italic' } : null, typeof cell?.fg === 'string' ? { color: cell.fg } : null]}
            >
              {text}
            </T>
            {flag && (
              <View style={[styles.flag, { backgroundColor: flag.color }]}>
                <T variant="caption" style={styles.flagText} numberOfLines={1}>
                  {flag.name}
                </T>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: space.gutter + 2, gap: 12, paddingBottom: 12 }}>
        {header}
        <TextInput
          value={sheet.title}
          editable={canEdit}
          placeholder="Untitled sheet"
          placeholderTextColor={colors.textTertiary}
          onChangeText={(t) => {
            if (!doc) return;
            editTitle(doc, t, null);
            live.changed();
          }}
          style={{ ...type.serifTitle, lineHeight: undefined, color: colors.text, padding: 0 }}
          accessibilityLabel="Title"
        />
      </View>
      <ScrollView horizontal bounces={false} contentContainerStyle={{ width: totalW }} style={{ flex: 1, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
        <View style={{ width: totalW, flex: 1 }}>
          <View style={[styles.tr, { height: 28, backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
            <View style={{ width: HEAD_W }} />
            {Array.from({ length: cols }, (_, c) => (
              <View key={c} style={[styles.colHead, { width: width(c), borderRightColor: colors.border }]}>
                <T variant="caption" tone="tertiary">
                  {colName(c)}
                </T>
              </View>
            ))}
          </View>
          <FlatList
            data={Array.from({ length: rows }, (_, r) => r)}
            keyExtractor={(r) => String(r)}
            renderItem={({ item }) => renderRow(item)}
            getItemLayout={(_, i) => ({ length: ROW_H, offset: ROW_H * i, index: i })}
            initialNumToRender={30}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            extraData={[sheet.cells, sel, peers, value]}
          />
        </View>
      </ScrollView>
      {sel && (
        <View style={[styles.editBar, { backgroundColor: colors.bgElevated, borderTopColor: colors.border }]}>
          <View style={[styles.ref, { backgroundColor: colors.surface }]}>
            <T variant="mono">{cellRef(sel.r, sel.c)}</T>
          </View>
          <TextInput
            value={draft}
            editable={canEdit}
            placeholder={canEdit ? 'Type a value or =formula' : ''}
            placeholderTextColor={colors.textTertiary}
            onChangeText={(t) => {
              editing.current = true;
              setDraft(t);
            }}
            onSubmitEditing={() => {
              commit();
              if (sel.r + 1 < rows) pick(sel.r + 1, sel.c);
            }}
            onBlur={commit}
            returnKeyType="next"
            autoCorrect={false}
            autoCapitalize="none"
            style={[inputType.callout, styles.input, { color: colors.text, backgroundColor: colors.surface }]}
            accessibilityLabel={`Cell ${cellRef(sel.r, sel.c)}`}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tr: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  head: { alignItems: 'center', justifyContent: 'center', borderRightWidth: StyleSheet.hairlineWidth },
  colHead: { alignItems: 'center', justifyContent: 'center', borderRightWidth: StyleSheet.hairlineWidth },
  td: { justifyContent: 'center', paddingHorizontal: 6, borderRightWidth: StyleSheet.hairlineWidth, borderColor: 'transparent' },
  flag: { position: 'absolute', top: -9, left: -2, borderRadius: radius.pill, paddingHorizontal: 6, paddingVertical: 1, maxWidth: 120 },
  flagText: { color: '#fff', fontSize: 10.5 },
  editBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space.gutter, paddingTop: 10, paddingBottom: 28, borderTopWidth: StyleSheet.hairlineWidth },
  ref: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.xs },
  input: { flex: 1, paddingHorizontal: 12, paddingVertical: 9, borderRadius: radius.sm },
});
