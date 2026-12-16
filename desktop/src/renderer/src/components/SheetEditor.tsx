import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';

import type { Cell, Sheet } from '@/lib/docs';
import { cellRef, colName, computeAll, display, FErr, literal, mapRefs, parseRef, shiftFormula } from '@/lib/formula';

/**
 * A spreadsheet that works like Excel: type into a cell, Enter and Tab to move, formulas with =,
 * and the shortcuts people already know. Copy and paste go to and from Excel or Google Sheets as
 * tab-separated text.
 */

type Pos = { r: number; c: number };
const DEFAULT_W = 104;
const ROW_H = 30;
const MAX_COLS = 702;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
const writeClipboard = (t: string) => (window.tentey.clipboard ? window.tentey.clipboard.write(t) : navigator.clipboard.writeText(t));
const readClipboard = async () => (window.tentey.clipboard ? window.tentey.clipboard.read() : navigator.clipboard.readText());
const tsvCell = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function SheetEditor({ sheet, onChange, active }: { sheet: Sheet; onChange: (s: Sheet) => void; active: boolean }) {
  const [sel, setSel] = useState<Pos>({ r: 0, c: 0 });
  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 });
  const [edit, setEdit] = useState<{ value: string; fresh: boolean; inBar?: boolean } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const undo = useRef<Record<string, Cell>[]>([]);
  const redo = useRef<Record<string, Cell>[]>([]);
  const clip = useRef<{ text: string; cells: (Cell | undefined)[][]; origin: Pos; cut: boolean } | null>(null);
  const dragging = useRef(false);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;

  const raw = useCallback((r: number, c: number) => sheet.cells[cellRef(r, c)]?.v, [sheet.cells]);
  const value = useMemo(() => computeAll(raw), [raw]);
  const width = (c: number) => sheet.widths[c] ?? DEFAULT_W;

  const r0 = Math.min(sel.r, anchor.r);
  const r1 = Math.max(sel.r, anchor.r);
  const c0 = Math.min(sel.c, anchor.c);
  const c1 = Math.max(sel.c, anchor.c);
  const inRange = (r: number, c: number) => r >= r0 && r <= r1 && c >= c0 && c <= c1;

  /** Every change goes through here, so Ctrl+Z can take it back. */
  const commitCells = useCallback(
    (next: Record<string, Cell>, extra: Partial<Sheet> = {}) => {
      const s = sheetRef.current;
      undo.current.push(s.cells);
      if (undo.current.length > 200) undo.current.shift();
      redo.current = [];
      onChange({ ...s, ...extra, cells: next, updatedAt: Date.now() });
    },
    [onChange],
  );
  const setRaw = (updates: [Pos, string | null][]) => {
    const next = { ...sheetRef.current.cells };
    for (const [p, v] of updates) {
      const k = cellRef(p.r, p.c);
      if (v === null || v === '') {
        if (next[k]?.b || next[k]?.i) next[k] = { ...next[k]!, v: '' };
        else delete next[k];
      } else next[k] = { ...next[k], v };
    }
    commitCells(next);
  };

  const used = useMemo(() => {
    let mr = -1;
    let mc = -1;
    for (const k of Object.keys(sheet.cells)) {
      if (!sheet.cells[k]?.v) continue;
      const p = parseRef(k);
      if (p) {
        mr = Math.max(mr, p.r);
        mc = Math.max(mc, p.c);
      }
    }
    return { r: mr, c: mc };
  }, [sheet.cells]);

  // Room to keep going: more rows and columns appear as you reach the edge.
  const grow = (p: Pos) => {
    const s = sheetRef.current;
    if (p.r >= s.rows - 3 || p.c >= s.cols - 2) onChange({ ...s, rows: p.r >= s.rows - 3 ? s.rows + 50 : s.rows, cols: p.c >= s.cols - 2 ? Math.min(MAX_COLS, s.cols + 10) : s.cols });
  };

  const moveTo = (p: Pos, extend = false) => {
    const q = { r: clamp(p.r, 0, 1_000_000), c: clamp(p.c, 0, MAX_COLS - 1) };
    setSel(q);
    if (!extend) setAnchor(q);
    grow(q);
  };

  // Keep the active cell in view.
  useEffect(() => {
    const el = grid.current?.querySelector<HTMLElement>(`[data-cell="${sel.r}:${sel.c}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [sel]);

  useEffect(() => {
    if (edit && !edit.inBar) input.current?.focus();
  }, [edit]);

  const focusGrid = () => grid.current?.focus({ preventScroll: true });

  const commitEdit = (then?: Pos) => {
    if (!edit) return;
    const before = raw(sel.r, sel.c) ?? '';
    if (edit.value !== before) setRaw([[sel, edit.value]]);
    setEdit(null);
    if (then) moveTo(then);
    focusGrid();
  };

  const has = (r: number, c: number) => !!sheetRef.current.cells[cellRef(r, c)]?.v;
  /** Ctrl+arrow: to the edge of the data, as in Excel. */
  const jump = (p: Pos, dr: number, dc: number): Pos => {
    const lastR = Math.max(sheet.rows - 1, used.r);
    const lastC = Math.max(sheet.cols - 1, used.c);
    const inside = (q: Pos) => q.r >= 0 && q.c >= 0 && q.r <= lastR && q.c <= lastC;
    let q = { ...p };
    const step = (x: Pos) => ({ r: x.r + dr, c: x.c + dc });
    if (has(q.r, q.c) && inside(step(q)) && has(step(q).r, step(q).c)) {
      while (inside(step(q)) && has(step(q).r, step(q).c)) q = step(q);
      return q;
    }
    q = step(q);
    while (inside(q) && !has(q.r, q.c)) {
      if (!inside(step(q))) return q;
      q = step(q);
    }
    return inside(q) ? q : p;
  };

  const rangeCells = () => {
    const out: Pos[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push({ r, c });
    return out;
  };

  const toggleStyle = (key: 'b' | 'i') => {
    const next = { ...sheetRef.current.cells };
    const all = rangeCells().every((p) => next[cellRef(p.r, p.c)]?.[key]);
    for (const p of rangeCells()) {
      const k = cellRef(p.r, p.c);
      const cur = next[k] ?? { v: '' };
      const upd = { ...cur, [key]: !all };
      if (!upd[key]) delete upd[key];
      if (!upd.v && !upd.b && !upd.i) delete next[k];
      else next[k] = upd;
    }
    commitCells(next);
  };

  const fill = (down: boolean) => {
    const next = { ...sheetRef.current.cells };
    const single = down ? r0 === r1 : c0 === c1;
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const src = down ? { r: single ? r - 1 : r0, c } : { r, c: single ? c - 1 : c0 };
        if (src.r < 0 || src.c < 0 || (src.r === r && src.c === c)) continue;
        const from = next[cellRef(src.r, src.c)];
        const k = cellRef(r, c);
        if (!from) delete next[k];
        else next[k] = { ...from, v: shiftFormula(from.v, r - src.r, c - src.c) };
      }
    commitCells(next);
  };

  const shiftRows = (at: number, n: number) => {
    const s = sheetRef.current;
    const next: Record<string, Cell> = {};
    const move = (r: number) => (n > 0 ? (r >= at ? r + n : r) : r >= at - n ? r + n : r >= at ? -1 : r);
    for (const [k, cell] of Object.entries(s.cells)) {
      const p = parseRef(k);
      if (!p) continue;
      const nr = move(p.r);
      if (nr < 0) continue;
      next[cellRef(nr, p.c)] = { ...cell, v: mapRefs(cell.v, (r, c) => (move(r) < 0 ? null : { r: move(r), c })) };
    }
    commitCells(next, { rows: Math.max(s.rows + Math.max(n, 0), 20) });
  };
  const shiftCols = (at: number, n: number) => {
    const s = sheetRef.current;
    const next: Record<string, Cell> = {};
    const move = (c: number) => (n > 0 ? (c >= at ? c + n : c) : c >= at - n ? c + n : c >= at ? -1 : c);
    for (const [k, cell] of Object.entries(s.cells)) {
      const p = parseRef(k);
      if (!p) continue;
      const nc = move(p.c);
      if (nc < 0) continue;
      next[cellRef(p.r, nc)] = { ...cell, v: mapRefs(cell.v, (r, c) => (move(c) < 0 ? null : { r, c: move(c) })) };
    }
    const widths: Record<number, number> = {};
    for (const [c, w] of Object.entries(s.widths)) {
      const nc = move(Number(c));
      if (nc >= 0) widths[nc] = w;
    }
    commitCells(next, { widths, cols: Math.min(MAX_COLS, s.cols + Math.max(n, 0)) });
  };

  const wholeCols = r0 === 0 && r1 >= sheet.rows - 1;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (edit) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    const go = (p: Pos) => {
      e.preventDefault();
      moveTo(p, e.shiftKey);
    };
    if (mod && !e.altKey) {
      const lower = k.toLowerCase();
      if (k.startsWith('Arrow')) {
        const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k]!;
        return go(jump(sel, d[0]!, d[1]!));
      }
      if (lower === 'c' || lower === 'x') {
        e.preventDefault();
        return copyOut(lower === 'x');
      }
      if (lower === 'v') {
        e.preventDefault();
        void readClipboard().then(pasteIn);
        return;
      }
      if (k === 'Home') return go({ r: 0, c: 0 });
      if (k === 'End') return go({ r: Math.max(used.r, 0), c: Math.max(used.c, 0) });
      if (lower === 'a') {
        e.preventDefault();
        setAnchor({ r: 0, c: 0 });
        setSel({ r: Math.max(used.r, sheet.rows - 1), c: Math.max(used.c, sheet.cols - 1) });
        return;
      }
      if (lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        const prev = undo.current.pop();
        if (prev) {
          redo.current.push(sheetRef.current.cells);
          onChange({ ...sheetRef.current, cells: prev, updatedAt: Date.now() });
        }
        return;
      }
      if (lower === 'y' || (lower === 'z' && e.shiftKey)) {
        e.preventDefault();
        const nxt = redo.current.pop();
        if (nxt) {
          undo.current.push(sheetRef.current.cells);
          onChange({ ...sheetRef.current, cells: nxt, updatedAt: Date.now() });
        }
        return;
      }
      if (lower === 'b' || lower === 'i') {
        e.preventDefault();
        return toggleStyle(lower);
      }
      if (lower === 'd' || lower === 'r') {
        e.preventDefault();
        return fill(lower === 'd');
      }
      if (k === ';' || k === ':') {
        e.preventDefault();
        const now = new Date();
        return setRaw([[sel, e.shiftKey || k === ':' ? now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : now.toLocaleDateString()]]);
      }
      if (k === ' ') {
        e.preventDefault();
        setAnchor({ r: 0, c: c0 });
        setSel({ r: sheet.rows - 1, c: c1 });
        return;
      }
      if ((k === '+' || ((k === '=' || e.code === 'Equal') && e.shiftKey)) && !(k === '=' && !e.shiftKey)) {
        e.preventDefault();
        return wholeCols ? shiftCols(c0, c1 - c0 + 1) : shiftRows(r0, r1 - r0 + 1);
      }
      if (k === '-' || e.code === 'Minus') {
        e.preventDefault();
        if (wholeCols) shiftCols(c0, -(c1 - c0 + 1));
        else shiftRows(r0, -(r1 - r0 + 1));
        moveTo({ r: r0, c: c0 });
        return;
      }
      return;
    }
    if (e.altKey && (k === '=' || e.code === 'Equal')) {
      // AutoSum: add up the numbers above (or to the left).
      e.preventDefault();
      let top = sel.r - 1;
      while (top >= 0 && typeof value(top, sel.c) === 'number') top--;
      if (top < sel.r - 1) return setEdit({ value: `=SUM(${cellRef(top + 1, sel.c)}:${cellRef(sel.r - 1, sel.c)})`, fresh: false });
      let left = sel.c - 1;
      while (left >= 0 && typeof value(sel.r, left) === 'number') left--;
      return setEdit({ value: left < sel.c - 1 ? `=SUM(${cellRef(sel.r, left + 1)}:${cellRef(sel.r, sel.c - 1)})` : '=SUM()', fresh: false });
    }
    if (e.shiftKey && k === ' ') {
      e.preventDefault();
      setAnchor({ r: r0, c: 0 });
      setSel({ r: r1, c: sheet.cols - 1 });
      return;
    }
    switch (k) {
      case 'ArrowUp':
        return go({ r: Math.max(0, sel.r - 1), c: sel.c });
      case 'ArrowDown':
        return go({ r: sel.r + 1, c: sel.c });
      case 'ArrowLeft':
        return go({ r: sel.r, c: Math.max(0, sel.c - 1) });
      case 'ArrowRight':
        return go({ r: sel.r, c: sel.c + 1 });
      case 'PageDown':
        return go({ r: sel.r + 20, c: sel.c });
      case 'PageUp':
        return go({ r: Math.max(0, sel.r - 20), c: sel.c });
      case 'Home':
        return go({ r: sel.r, c: 0 });
      case 'Enter':
        e.preventDefault();
        return moveTo({ r: e.shiftKey ? Math.max(0, sel.r - 1) : sel.r + 1, c: sel.c });
      case 'Tab':
        e.preventDefault();
        return moveTo({ r: sel.r, c: e.shiftKey ? Math.max(0, sel.c - 1) : sel.c + 1 });
      case 'F2':
        e.preventDefault();
        return setEdit({ value: raw(sel.r, sel.c) ?? '', fresh: false });
      case 'Delete':
        e.preventDefault();
        return setRaw(rangeCells().map((p) => [p, null]));
      case 'Backspace':
        e.preventDefault();
        setRaw([[sel, null]]);
        return setEdit({ value: '', fresh: true });
      case 'Escape':
        return setAnchor(sel);
    }
    if (k.length === 1 && !e.altKey) {
      e.preventDefault();
      setAnchor(sel);
      setEdit({ value: k, fresh: true });
    }
  };

  const onEditKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const k = e.key;
    if (k === 'Enter') {
      e.preventDefault();
      return commitEdit({ r: e.shiftKey ? Math.max(0, sel.r - 1) : sel.r + 1, c: sel.c });
    }
    if (k === 'Tab') {
      e.preventDefault();
      return commitEdit({ r: sel.r, c: e.shiftKey ? Math.max(0, sel.c - 1) : sel.c + 1 });
    }
    if (k === 'Escape') {
      e.preventDefault();
      setEdit(null);
      return focusGrid();
    }
    if (edit?.fresh && k.startsWith('Arrow')) {
      e.preventDefault();
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k]!;
      return commitEdit({ r: Math.max(0, sel.r + d[0]!), c: Math.max(0, sel.c + d[1]!) });
    }
    if (k === 'F2') {
      e.preventDefault();
      setEdit((x) => (x ? { ...x, fresh: !x.fresh } : x));
    }
    e.stopPropagation();
  };

  // Copy, cut and paste, as tab-separated text that Excel and Google Sheets understand.
  const copyOut = (cut: boolean) => {
    const cells: (Cell | undefined)[][] = [];
    const lines: string[] = [];
    for (let r = r0; r <= r1; r++) {
      const row: (Cell | undefined)[] = [];
      const text: string[] = [];
      for (let c = c0; c <= c1; c++) {
        row.push(sheetRef.current.cells[cellRef(r, c)]);
        text.push(tsvCell(display(value(r, c))));
      }
      cells.push(row);
      lines.push(text.join('\t'));
    }
    const text = lines.join('\r\n');
    void writeClipboard(text);
    clip.current = { text, cells, origin: { r: r0, c: c0 }, cut };
  };
  const pasteIn = (text: string) => {
    const next = { ...sheetRef.current.cells };
    const norm = (t: string) => t.replace(/\r\n/g, '\n').replace(/\n$/, '');
    const internal = clip.current && norm(clip.current.text) === norm(text) ? clip.current : null;
    if (internal) {
      // From this sheet: formulas move with the paste, as in Excel.
      if (internal.cut) internal.cells.forEach((row, i) => row.forEach((_, j) => delete next[cellRef(internal.origin.r + i, internal.origin.c + j)]));
      internal.cells.forEach((row, i) =>
        row.forEach((cell, j) => {
          const k = cellRef(r0 + i, c0 + j);
          if (!cell) delete next[k];
          else next[k] = { ...cell, v: internal.cut ? cell.v : shiftFormula(cell.v, r0 - internal.origin.r, c0 - internal.origin.c) };
        }),
      );
      setAnchor({ r: r0, c: c0 });
      setSel({ r: r0 + internal.cells.length - 1, c: c0 + (internal.cells[0]?.length ?? 1) - 1 });
      if (internal.cut) clip.current = null;
    } else {
      const rows = parseTsv(norm(text));
      rows.forEach((row, i) =>
        row.forEach((v, j) => {
          const k = cellRef(r0 + i, c0 + j);
          if (v === '') delete next[k];
          else next[k] = { ...next[k], v };
        }),
      );
      setAnchor({ r: r0, c: c0 });
      setSel({ r: r0 + Math.max(rows.length, 1) - 1, c: c0 + Math.max(...rows.map((x) => x.length), 1) - 1 });
    }
    commitCells(next);
  };

  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  // Column widths: drag the edge of a column's letter.
  const resize = (c: number) => (e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = width(c);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const w = clamp(startW + ev.clientX - startX, 36, 600);
      onChange({ ...sheetRef.current, widths: { ...sheetRef.current.widths, [c]: w } });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const rows = Math.max(sheet.rows, used.r + 20);
  const cols = Math.max(sheet.cols, used.c + 2);
  const activeRaw = raw(sel.r, sel.c) ?? '';
  const ref = r0 === r1 && c0 === c1 ? cellRef(sel.r, sel.c) : `${cellRef(r0, c0)}:${cellRef(r1, c1)}`;

  const stats = useMemo(() => {
    if (r0 === r1 && c0 === c1) return null;
    let sum = 0;
    let n = 0;
    let count = 0;
    for (let r = r0; r <= Math.min(r1, used.r); r++)
      for (let c = c0; c <= Math.min(c1, used.c); c++) {
        const v = value(r, c);
        if (v !== null && v !== '') count++;
        if (typeof v === 'number') {
          sum += v;
          n++;
        }
      }
    return { sum, n, count };
  }, [r0, r1, c0, c1, value, used]);

  return (
    <div className="sheet">
      <div className="sheet-bar">
        <span className="sheet-ref">{ref}</span>
        <span className="sheet-fx">fx</span>
        <input
          className="sheet-formula"
          value={edit ? edit.value : activeRaw}
          onFocus={() => !edit && setEdit({ value: activeRaw, fresh: false, inBar: true })}
          onChange={(e) => setEdit({ value: e.target.value, fresh: false, inBar: true })}
          onKeyDown={onEditKey}
          onBlur={() => edit?.inBar && commitEdit()}
          aria-label="Formula"
          spellCheck={false}
        />
      </div>
      <div className="sheet-grid" ref={grid} tabIndex={0} onKeyDown={onKey} role="grid" aria-label="Spreadsheet">
        <table style={{ width: 48 + Array.from({ length: cols }, (_, c) => width(c)).reduce((a, b) => a + b, 0) }}>
          <colgroup>
            <col style={{ width: 48 }} />
            {Array.from({ length: cols }, (_, c) => (
              <col key={c} style={{ width: width(c) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th
                className="corner"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setAnchor({ r: 0, c: 0 });
                  setSel({ r: rows - 1, c: cols - 1 });
                  focusGrid();
                }}
              />
              {Array.from({ length: cols }, (_, c) => (
                <th
                  key={c}
                  className={c >= c0 && c <= c1 ? 'on' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (edit) commitEdit();
                    if (e.shiftKey) setSel({ r: rows - 1, c });
                    else {
                      setAnchor({ r: 0, c });
                      setSel({ r: rows - 1, c });
                    }
                    focusGrid();
                  }}
                >
                  {colName(c)}
                  <span className="col-grip" onPointerDown={resize(c)} onDoubleClick={() => onChange({ ...sheetRef.current, widths: { ...sheetRef.current.widths, [c]: DEFAULT_W } })} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => (
              <tr key={r} style={{ height: ROW_H }}>
                <th
                  className={r >= r0 && r <= r1 ? 'on' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (edit) commitEdit();
                    if (e.shiftKey) setSel({ r, c: cols - 1 });
                    else {
                      setAnchor({ r, c: 0 });
                      setSel({ r, c: cols - 1 });
                    }
                    focusGrid();
                  }}
                >
                  {r + 1}
                </th>
                {Array.from({ length: cols }, (_, c) => {
                  const cell = sheet.cells[cellRef(r, c)];
                  const v = cell?.v ? value(r, c) : null;
                  const isActive = sel.r === r && sel.c === c;
                  const editing = isActive && edit && !edit.inBar;
                  const cls = [
                    inRange(r, c) && !(r0 === r1 && c0 === c1) ? 'in' : '',
                    isActive ? 'active' : '',
                    typeof v === 'number' ? 'num' : '',
                    v instanceof FErr ? 'err' : '',
                    cell?.b ? 'b' : '',
                    cell?.i ? 'i' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <td
                      key={c}
                      data-cell={`${r}:${c}`}
                      className={cls}
                      onMouseDown={(e) => {
                        if (editing) return;
                        e.preventDefault();
                        if (edit) commitEdit();
                        dragging.current = true;
                        if (e.shiftKey) setSel({ r, c });
                        else {
                          setSel({ r, c });
                          setAnchor({ r, c });
                        }
                        focusGrid();
                      }}
                      onMouseEnter={() => dragging.current && setSel({ r, c })}
                      onDoubleClick={() => setEdit({ value: raw(r, c) ?? '', fresh: false })}
                    >
                      {editing ? (
                        <input
                          ref={input}
                          className="cell-input"
                          value={edit.value}
                          onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                          onKeyDown={onEditKey}
                          onBlur={() => commitEdit()}
                          spellCheck={false}
                        />
                      ) : (
                        display(v)
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sheet-foot">
        {stats ? (
          <span>
            {stats.n > 0 && (
              <>
                Sum <b>{display(stats.sum)}</b> · Average <b>{display(stats.sum / stats.n)}</b> ·{' '}
              </>
            )}
            Count <b>{stats.count}</b>
          </span>
        ) : (
          <span className="sheet-hint">
            Type = for a formula · Ctrl+D fills down · Ctrl+Shift+= inserts a row · Alt+= adds up the column
          </span>
        )}
      </div>
    </div>
  );
}

/** The sheet's cells for exporting: what Excel needs to rebuild it, and plain text for CSV. */
export function sheetExport(sheet: Sheet) {
  const get = computeAll((r, c) => sheet.cells[cellRef(r, c)]?.v);
  let mr = -1;
  let mc = -1;
  for (const k of Object.keys(sheet.cells)) {
    const p = parseRef(k);
    if (p && sheet.cells[k]?.v) {
      mr = Math.max(mr, p.r);
      mc = Math.max(mc, p.c);
    }
  }
  const rows: { v: string | number | boolean | null; f?: string; b?: boolean; i?: boolean }[][] = [];
  const csv: string[] = [];
  for (let r = 0; r <= mr; r++) {
    const row: (typeof rows)[number] = [];
    const line: string[] = [];
    for (let c = 0; c <= mc; c++) {
      const cell = sheet.cells[cellRef(r, c)];
      const v = cell?.v ? get(r, c) : null;
      const out = v instanceof FErr ? v.code : v;
      row.push({ v: out, ...(cell?.v?.startsWith('=') && cell.v.length > 1 ? { f: cell.v.slice(1) } : {}), ...(cell?.b ? { b: true } : {}), ...(cell?.i ? { i: true } : {}) });
      const s = display(v);
      line.push(/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    }
    rows.push(row);
    csv.push(line.join(','));
  }
  return { xlsx: { rows, widths: Array.from({ length: mc + 1 }, (_, c) => sheet.widths[c] ?? DEFAULT_W) }, csv: csv.join('\r\n') };
}

export { literal };
