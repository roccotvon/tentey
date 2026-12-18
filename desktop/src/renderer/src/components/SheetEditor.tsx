import './sheet.css';

import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUpZA,
  Baseline,
  Bold,
  ChevronDown,
  ChevronUp,
  DecimalsArrowLeft,
  DecimalsArrowRight,
  Eraser,
  Italic,
  PaintBucket,
  Redo2,
  Search,
  Snowflake,
  Strikethrough,
  Underline,
  Undo2,
  WrapText,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type PointerEvent as RPointerEvent } from 'react';

import type { Cell, NumFmt, Sheet } from '@/lib/docs';
import { autoFormat, cellRef, colName, computeAll, display, FErr, formatValue, FUNCTIONS, literal, mapRefs, parseInput, parseRef, refsIn, shiftFormula } from '@/lib/formula';
import { editText, entered, excelCode, FILLS, FORMATS, formatLabel, hasStyle, INKS, parseDelimited, styleOf } from '@/lib/sheetFormat';

/**
 * A spreadsheet that works like Excel: type into a cell, Enter and Tab to move, formulas with =,
 * number formats, colours, sorting, find and replace, a fill handle, and the shortcuts people
 * already know. Copy and paste go to and from Excel or Google Sheets as tab-separated text.
 */

type Pos = { r: number; c: number };
type Range = { r0: number; c0: number; r1: number; c1: number };
type Snap = { cells: Record<string, Cell>; freeze?: number };
const DEFAULT_W = 104;
const ROW_H = 30;
const MAX_COLS = 702;
/** Outline colours for the ranges a formula mentions while you edit it. */
const REF_COLORS = ['#b45309', '#15803d', '#be185d', '#7e22ce', '#b91c1c', '#4d7c0f'];

/** A cell's format: the one picked, else what its text reads as ("$5" currency, "12/16/2026" a date). */
const fmtOf = (cell: Cell): NumFmt | undefined => cell.f ?? (cell.v.startsWith('=') ? autoFormat(cell.v) : (parseInput(cell.v).f ?? autoFormat(cell.v)));
/** What the engine reads: a cell formatted as text stays text ("00123" keeps its zeros). */
const rawOf = (cell?: Cell) => (cell?.f === 'text' && cell.v && !cell.v.startsWith('=') && !cell.v.startsWith("'") ? `'${cell.v}` : cell?.v);
/** The functions people reach for most come first in the suggestions. */
const POPULAR = ['SUM', 'AVERAGE', 'COUNT', 'IF', 'MAX', 'MIN', 'ROUND', 'VLOOKUP', 'XLOOKUP', 'SUMIF', 'SUMIFS', 'COUNTIF', 'COUNTIFS', 'IFERROR', 'INDEX', 'MATCH', 'TODAY', 'CONCAT', 'TEXT', 'AND', 'OR', 'LEFT', 'RIGHT', 'LEN', 'TRIM', 'UPPER', 'DATE', 'NOW', 'ABS', 'AVERAGEIF', 'COUNTA', 'MEDIAN', 'PMT', 'NPV', 'IRR'];
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const writeClipboard = (t: string) => (window.tentey.clipboard ? window.tentey.clipboard.write(t) : navigator.clipboard.writeText(t));
const readClipboard = async () => (window.tentey.clipboard ? window.tentey.clipboard.read() : navigator.clipboard.readText());
const tsvCell = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/** Day and month names continue when you drag the fill handle: Mon, Tue, Wed. */
const SERIES = [
  ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ['Q1', 'Q2', 'Q3', 'Q4'],
];
const sameCase = (model: string, word: string) => (model === model.toUpperCase() ? word.toUpperCase() : model === model.toLowerCase() ? word.toLowerCase() : word);

/** What the fill handle writes into the cells it's dragged over, continuing the pattern of `src`. */
function continueSeries(src: (Cell | undefined)[], count: number, srcPos: (j: number) => Pos, dstPos: (i: number) => Pos): (Cell | undefined)[] {
  const n = src.length;
  const vals = src.map((c) => (c?.v && !c.v.startsWith('=') ? c.v : null));
  const nums = vals.map((v) => (v === null ? NaN : Number(v)));
  const out: (Cell | undefined)[] = [];
  // Numbers (and dates, which are numbers): keep the step between them. One date steps by a day.
  if (nums.every(Number.isFinite) && n > 0) {
    const dateLike = src[0]?.f === 'date' || src[0]?.f === 'dt';
    if (n > 1 || dateLike) {
      const step = n > 1 ? (nums[n - 1]! - nums[0]!) / (n - 1) : 1;
      for (let i = 0; i < count; i++) out.push({ ...styleOf(src[i % n]), v: String(Math.round((nums[n - 1]! + step * (i + 1)) * 1e10) / 1e10) });
      return out;
    }
  }
  // Text ending in a number: Item 1, Item 2.
  const parts = vals.map((v) => (v === null ? null : /^(.*?)(\d+)$/.exec(v)));
  if (parts.every((p) => p && p[1] === parts[0]![1])) {
    const ns = parts.map((p) => Number(p![2]));
    const step = n > 1 ? (ns[n - 1]! - ns[0]!) / (n - 1) : 1;
    const width = parts[0]![2]!.length;
    if (Number.isInteger(step))
      for (let i = 0; i < count; i++) out.push({ ...styleOf(src[i % n]), v: `${parts[0]![1]}${String(ns[n - 1]! + step * (i + 1)).padStart(width, '0')}` });
    if (out.length) return out;
  }
  // Day and month names.
  for (const list of SERIES) {
    const idx = vals.map((v) => (v === null ? -1 : list.findIndex((w) => w.toLowerCase() === v.toLowerCase())));
    if (idx.every((x) => x >= 0)) {
      const step = n > 1 ? ((idx[n - 1]! - idx[0]!) / (n - 1)) % list.length : 1;
      if (!Number.isInteger(step)) break;
      for (let i = 0; i < count; i++) {
        const k = (((idx[n - 1]! + step * (i + 1)) % list.length) + list.length) % list.length;
        out.push({ ...styleOf(src[i % n]), v: sameCase(vals[i % n]!, list[k]!) });
      }
      return out;
    }
  }
  // Anything else repeats, and formulas move with it.
  for (let i = 0; i < count; i++) {
    const j = i % n;
    const s = src[j];
    if (!s) {
      out.push(undefined);
      continue;
    }
    const from = srcPos(j);
    const to = dstPos(i);
    out.push({ ...s, v: shiftFormula(s.v, to.r - from.r, to.c - from.c) });
  }
  return out;
}

/** Excel's sort order: numbers, then text (A to Z), then TRUE/FALSE, then errors; empty cells always last. */
function sortKey(v: ReturnType<ReturnType<typeof computeAll>>): [number, number | string] {
  if (v === null || v === '') return [9, 0];
  if (typeof v === 'number') return [0, v];
  if (typeof v === 'string') return [1, v];
  if (typeof v === 'boolean') return [2, v ? 1 : 0];
  return [3, 0];
}
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Which function the caret is inside, and which of its arguments, for the hint under the editor. */
function callAt(text: string): { name: string; arg: number } | null {
  const stack: { name: string; arg: number }[] = [];
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') inStr = !inStr;
    if (inStr) continue;
    if (ch === '(') stack.push({ name: (/([A-Za-z][A-Za-z0-9.]*)$/.exec(text.slice(0, i))?.[1] ?? '').toUpperCase(), arg: 0 });
    else if (ch === ')') stack.pop();
    else if ((ch === ',' || ch === ';') && stack.length) stack[stack.length - 1]!.arg++;
  }
  return stack.length ? stack[stack.length - 1]! : null;
}
/** Where a cell reference can go in a formula being typed: right after =, an operator, ( or a comma. */
const pointable = (text: string, caret: number) => text.startsWith('=') && /[=(,;+\-*/^&<>:]\s*$/.test(text.slice(0, caret));

/** A teammate's selected cells in a live sheet. */
export type SheetPeer = { key: string; name: string; color: string; r: number; c: number; r2: number; c2: number; moved: number };
/** A live sheet (shared with a team): others' selections, telling them yours, and undo of your own edits only. */
export type SheetLive = { peers: SheetPeer[]; onSelect: (s: { r: number; c: number; r2: number; c2: number } | null) => void; onUndo: (redo: boolean) => void };

export function SheetEditor({ sheet, onChange, active, live }: { sheet: Sheet; onChange: (s: Sheet) => void; active: boolean; live?: SheetLive }) {
  const [sel, setSel] = useState<Pos>({ r: 0, c: 0 });
  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 });
  const [edit, setEdit] = useState<{ value: string; fresh: boolean; inBar?: boolean } | null>(null);
  const [caret, setCaret] = useState(0);
  const [ac, setAc] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [pop, setPop] = useState<'fmt' | 'bg' | 'fg' | 'fx' | null>(null);
  const [fxQ, setFxQ] = useState('');
  const [find, setFind] = useState<{ q: string; rep: string; replace: boolean; i: number } | null>(null);
  const [fillTo, setFillTo] = useState<Range | null>(null);
  const [boxes, setBoxes] = useState<{ sel?: CSSProperties; refs: CSSProperties[]; clip?: CSSProperties; fill?: CSSProperties; peers: { key: string; name: string; quiet: boolean; style: CSSProperties }[] }>({ refs: [], peers: [] });
  const [clipOn, setClipOn] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLInputElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const undo = useRef<Snap[]>([]);
  const redo = useRef<Snap[]>([]);
  const clip = useRef<{ text: string; cells: (Cell | undefined)[][]; origin: Pos; cut: boolean } | null>(null);
  const dragging = useRef<'select' | 'point' | null>(null);
  const pointFrom = useRef<{ start: number; end: number; at: Pos } | null>(null);
  /** Set when Escape cancels an edit, so the box closing (a blur) doesn't save what was typed. */
  const cancelled = useRef(false);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const liveRef = useRef(live);
  liveRef.current = live;
  void active;

  const raw = useCallback((r: number, c: number) => rawOf(sheet.cells[cellRef(r, c)]), [sheet.cells]);
  const value = useMemo(() => computeAll(raw, { rows: Math.max(sheet.rows, 1), cols: Math.max(sheet.cols, 1) }), [raw, sheet.rows, sheet.cols]);
  const width = (c: number) => sheet.widths[c] ?? DEFAULT_W;
  /** A cell as it shows: worked out, then formatted. */
  const shown = useCallback(
    (r: number, c: number) => {
      const cell = sheet.cells[cellRef(r, c)];
      if (!cell?.v) return '';
      return formatValue(value(r, c), fmtOf(cell), cell.d);
    },
    [sheet.cells, value],
  );

  const r0 = Math.min(sel.r, anchor.r);
  const r1 = Math.max(sel.r, anchor.r);
  const c0 = Math.min(sel.c, anchor.c);
  const c1 = Math.max(sel.c, anchor.c);
  const single = r0 === r1 && c0 === c1;
  const inRange = (r: number, c: number) => r >= r0 && r <= r1 && c >= c0 && c <= c1;
  const activeCell = sheet.cells[cellRef(sel.r, sel.c)];

  /** Every change goes through here, so Ctrl+Z can take it back. */
  const commit = useCallback(
    (cells: Record<string, Cell>, extra: Partial<Sheet> = {}) => {
      const s = sheetRef.current;
      undo.current.push({ cells: s.cells, freeze: s.freeze });
      if (undo.current.length > 200) undo.current.shift();
      redo.current = [];
      onChange({ ...s, ...extra, cells, updatedAt: Date.now() });
    },
    [onChange],
  );
  const restore = (from: Snap[], to: Snap[]) => {
    // Shared: undo takes back your own edits only, never a teammate's.
    if (liveRef.current) return liveRef.current.onUndo(from === redo.current);
    const snap = from.pop();
    if (!snap) return;
    const s = sheetRef.current;
    to.push({ cells: s.cells, freeze: s.freeze });
    onChange({ ...s, cells: snap.cells, freeze: snap.freeze, updatedAt: Date.now() });
  };

  /** Puts typed text into cells, reading it as Excel would ("$5" is currency, "12/16/2026" a date). */
  const enter = (updates: [Pos, string | null][]) => {
    const next = { ...sheetRef.current.cells };
    for (const [p, v] of updates) {
      const k = cellRef(p.r, p.c);
      const cell = entered(next[k], v ?? '');
      if (cell) next[k] = cell;
      else delete next[k];
    }
    commit(next);
  };

  const used = useMemo(() => {
    let mr = -1;
    let mc = -1;
    for (const k of Object.keys(sheet.cells)) {
      const cell = sheet.cells[k];
      if (!cell?.v && !hasStyle(cell)) continue;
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

  // Tell teammates which cells are selected (a live sheet).
  useEffect(() => {
    liveRef.current?.onSelect({ r: sel.r, c: sel.c, r2: anchor.r, c2: anchor.c });
  }, [sel, anchor]);
  // A teammate's name fades a few seconds after they stop moving.
  const [, setTick] = useState(0);
  useEffect(() => {
    const next = Math.min(...(live?.peers ?? []).map((p) => p.moved + 3600 - Date.now()).filter((n) => n > 0));
    if (!Number.isFinite(next)) return;
    const t = setTimeout(() => setTick((n) => n + 1), next);
    return () => clearTimeout(t);
  }, [live?.peers]);

  // Keep the active cell in view.
  useEffect(() => {
    const el = grid.current?.querySelector<HTMLElement>(`[data-cell="${sel.r}:${sel.c}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [sel]);

  useEffect(() => {
    if (edit && !edit.inBar && document.activeElement !== input.current) {
      input.current?.focus();
      const n = input.current?.value.length ?? 0;
      input.current?.setSelectionRange(n, n);
      setCaret(n);
    }
  }, [edit]);

  const focusGrid = () => grid.current?.focus({ preventScroll: true });

  const commitEdit = (then?: Pos) => {
    if (!edit) return;
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    if (edit.value !== editText(activeCell)) enter([[sel, edit.value]]);
    setEdit(null);
    setAc(0);
    if (then) moveTo(then);
    focusGrid();
  };
  const startEdit = (value: string, fresh: boolean) => {
    cancelled.current = false;
    setClipOn(false);
    setEdit({ value, fresh });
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

  /** The selected cells, but whole rows and columns only as far as the data goes. */
  const rangeCells = () => {
    const out: Pos[] = [];
    const lastR = Math.min(r1, Math.max(r0, used.r));
    const lastC = Math.min(c1, Math.max(c0, used.c));
    for (let r = r0; r <= lastR; r++) for (let c = c0; c <= lastC; c++) out.push({ r, c });
    return out;
  };

  /** Changes the look of every selected cell. */
  const restyle = (fn: (c: Cell) => Cell) => {
    const next = { ...sheetRef.current.cells };
    for (const p of rangeCells()) {
      const k = cellRef(p.r, p.c);
      const upd = fn({ ...(next[k] ?? { v: '' }) });
      for (const key of Object.keys(upd) as (keyof Cell)[]) if (upd[key] === undefined || upd[key] === false) delete upd[key];
      if (!upd.v && !hasStyle(upd)) delete next[k];
      else next[k] = upd;
    }
    commit(next);
  };
  const toggle = (key: 'b' | 'i' | 'u' | 's' | 'w') => {
    const all = rangeCells().every((p) => sheetRef.current.cells[cellRef(p.r, p.c)]?.[key]);
    restyle((c) => ({ ...c, [key]: !all }));
  };
  const setFormat = (f: NumFmt | undefined, d?: number) =>
    restyle((c) => ({ ...c, f, d: f === 'num' || f === 'cur' || f === 'pct' ? (c.f === f && c.d !== undefined ? c.d : d) : undefined }));
  const decimals = (delta: number) =>
    restyle((c) => {
      const v = Number(c.v);
      const f = c.f === 'num' || c.f === 'cur' || c.f === 'pct' ? c.f : Number.isFinite(v) && c.v !== '' && !c.f ? 'num' : c.f;
      if (f !== 'num' && f !== 'cur' && f !== 'pct') return c;
      const now = c.d ?? (f === 'pct' ? 0 : c.f ? 2 : (/\.(\d+)/.exec(display(v))?.[1]?.length ?? 0));
      return { ...c, f, d: clamp(now + delta, 0, 10) };
    });

  const fill = (down: boolean) => {
    const next = { ...sheetRef.current.cells };
    const one = down ? r0 === r1 : c0 === c1;
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const src = down ? { r: one ? r - 1 : r0, c } : { r, c: one ? c - 1 : c0 };
        if (src.r < 0 || src.c < 0 || (src.r === r && src.c === c)) continue;
        const from = next[cellRef(src.r, src.c)];
        const k = cellRef(r, c);
        if (!from) delete next[k];
        else next[k] = { ...from, v: shiftFormula(from.v, r - src.r, c - src.c) };
      }
    commit(next);
  };

  /** The fill handle let go over `to`: continue the selection's pattern into it. */
  const fillSeries = (to: Range) => {
    const next = { ...sheetRef.current.cells };
    const get = (r: number, c: number) => next[cellRef(r, c)];
    const put = (p: Pos, cell?: Cell) => {
      if (cell && (cell.v || hasStyle(cell))) next[cellRef(p.r, p.c)] = cell;
      else delete next[cellRef(p.r, p.c)];
    };
    if (to.c0 === c0 && to.c1 === c1) {
      const down = to.r0 > r1;
      const count = to.r1 - to.r0 + 1;
      for (let c = c0; c <= c1; c++) {
        const rows = Array.from({ length: r1 - r0 + 1 }, (_, j) => (down ? r0 + j : r1 - j));
        const dst = (i: number) => ({ r: down ? r1 + 1 + i : r0 - 1 - i, c });
        continueSeries(rows.map((r) => get(r, c)), count, (j) => ({ r: rows[j]!, c }), dst).forEach((cell, i) => put(dst(i), cell));
      }
    } else {
      const right = to.c0 > c1;
      const count = to.c1 - to.c0 + 1;
      for (let r = r0; r <= r1; r++) {
        const cols = Array.from({ length: c1 - c0 + 1 }, (_, j) => (right ? c0 + j : c1 - j));
        const dst = (i: number) => ({ r, c: right ? c1 + 1 + i : c0 - 1 - i });
        continueSeries(cols.map((c) => get(r, c)), count, (j) => ({ r, c: cols[j]! }), dst).forEach((cell, i) => put(dst(i), cell));
      }
    }
    commit(next);
    setAnchor({ r: Math.min(r0, to.r0), c: Math.min(c0, to.c0) });
    setSel({ r: Math.max(r1, to.r1), c: Math.max(c1, to.c1) });
    grow({ r: Math.max(r1, to.r1), c: Math.max(c1, to.c1) });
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
    commit(next, { rows: Math.max(s.rows + Math.max(n, 0), 20) });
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
    commit(next, { widths, cols: Math.min(MAX_COLS, s.cols + Math.max(n, 0)) });
  };

  const rows = Math.max(sheet.rows, used.r + 20);
  const cols = Math.max(sheet.cols, used.c + 2);
  const wholeCols = r0 === 0 && r1 >= rows - 1;
  const wholeRows = c0 === 0 && c1 >= cols - 1;

  /** Sorts the rows of the data (or of the selection) by the active cell's column. */
  const sortRows = (desc: boolean) => {
    const s = sheetRef.current;
    const box =
      !single && !wholeCols && r1 > r0 ? { top: r0, bottom: Math.min(r1, used.r), left: c0, right: Math.min(c1, Math.max(c0, used.c)) } : { top: s.freeze ? 1 : 0, bottom: used.r, left: 0, right: Math.max(used.c, sel.c) };
    // A totals row at the bottom (formulas over the rows above) stays where it is, as people expect.
    const sumsAbove = (r: number) =>
      Array.from({ length: box.right - box.left + 1 }, (_, i) => s.cells[cellRef(r, box.left + i)]?.v ?? '').some((v) => v.startsWith('=') && refsIn(v).some((g) => g.r0 < r && g.r1 >= box.top && g.r0 <= box.bottom));
    while (box.bottom > box.top && sumsAbove(box.bottom)) box.bottom--;
    if (box.bottom <= box.top) return;
    const list = Array.from({ length: box.bottom - box.top + 1 }, (_, i) => box.top + i);
    const key = (r: number) => sortKey(value(r, sel.c));
    list.sort((a, b) => {
      const [ka, va] = key(a);
      const [kb, vb] = key(b);
      if (ka === 9 || kb === 9) return ka - kb;
      const d = ka !== kb ? ka - kb : typeof va === 'number' && typeof vb === 'number' ? va - vb : collator.compare(String(va), String(vb));
      return desc ? -d : d;
    });
    const next = { ...s.cells };
    for (const r of list) for (let c = box.left; c <= box.right; c++) delete next[cellRef(r, c)];
    list.forEach((from, i) => {
      const to = box.top + i;
      for (let c = box.left; c <= box.right; c++) {
        const cell = s.cells[cellRef(from, c)];
        if (cell) next[cellRef(to, c)] = { ...cell, v: shiftFormula(cell.v, to - from, 0) };
      }
    });
    commit(next);
  };

  const clearFormats = () => restyle((c) => ({ v: c.v }));
  const clearContents = () => restyle((c) => ({ ...c, v: '' }));

  /* ---------- find and replace ---------- */

  const matches = useMemo(() => {
    if (!find?.q) return [] as Pos[];
    const q = find.q.toLowerCase();
    const out: Pos[] = [];
    for (const [k, cell] of Object.entries(sheet.cells)) {
      if (!cell.v) continue;
      const p = parseRef(k);
      if (!p) continue;
      if (cell.v.toLowerCase().includes(q) || shown(p.r, p.c).toLowerCase().includes(q)) out.push(p);
    }
    return out.sort((a, b) => a.r - b.r || a.c - b.c);
  }, [find?.q, sheet.cells, shown]);
  const goMatch = (i: number) => {
    if (!matches.length || !find) return;
    const j = ((i % matches.length) + matches.length) % matches.length;
    setFind({ ...find, i: j });
    moveTo(matches[j]!);
  };
  const replaceIn = (s: string) => (find ? s.replace(new RegExp(find.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), () => find.rep) : s);
  const replaceOne = () => {
    const p = matches[find?.i ?? 0];
    if (!p || !find) return;
    const cell = sheetRef.current.cells[cellRef(p.r, p.c)];
    if (!cell?.v.toLowerCase().includes(find.q.toLowerCase())) return goMatch(find.i + 1);
    commit({ ...sheetRef.current.cells, [cellRef(p.r, p.c)]: { ...cell, v: replaceIn(cell.v) } });
  };
  const replaceAll = () => {
    if (!find?.q) return;
    const next = { ...sheetRef.current.cells };
    for (const [k, cell] of Object.entries(next)) if (cell.v.toLowerCase().includes(find.q.toLowerCase())) next[k] = { ...cell, v: replaceIn(cell.v) };
    commit(next);
  };
  const openFind = (replace: boolean) => {
    setFind((f) => ({ q: f?.q ?? '', rep: f?.rep ?? '', replace: replace || !!f?.replace, i: 0 }));
    setTimeout(() => findInput.current?.select(), 0);
  };

  /* ---------- formula help: suggestions and the argument hint ---------- */

  const formulaText = edit?.value ?? '';
  const prefix = edit && formulaText.startsWith('=') ? (/(?:^=|[=(,;+\-*/^&<>:\s])([A-Za-z][A-Za-z0-9.]*)$/.exec(formulaText.slice(0, caret))?.[1] ?? '') : '';
  const suggestions = useMemo(() => {
    if (!prefix) return [];
    const p = prefix.toUpperCase();
    const rank = (n: string) => (POPULAR.indexOf(n) + 1 || 999);
    return FUNCTIONS.filter((f) => f.name.startsWith(p) && f.name !== p)
      .sort((a, b) => rank(a.name) - rank(b.name) || (a.name < b.name ? -1 : 1))
      .slice(0, 8);
  }, [prefix]);
  const call = edit && formulaText.startsWith('=') && !suggestions.length ? callAt(formulaText.slice(0, caret)) : null;
  const callFn = call ? FUNCTIONS.find((f) => f.name === call.name) : undefined;
  const editor = () => (edit?.inBar ? bar.current : input.current);
  const insertText = (text: string, from: number, to: number) => {
    if (!edit) return;
    const v = edit.value.slice(0, from) + text + edit.value.slice(to);
    setEdit({ ...edit, value: v, fresh: false });
    const at = from + text.length;
    setCaret(at);
    requestAnimationFrame(() => {
      const el = editor();
      el?.focus();
      el?.setSelectionRange(at, at);
    });
  };
  const acceptSuggestion = (name: string) => insertText(`${name}(`, caret - prefix.length, caret);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (edit) {
      // Typed faster than the cell's box took focus: keep the letter rather than lose it.
      if (e.target === grid.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setEdit((x) => (x ? { ...x, value: x.value + e.key } : x));
      }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    const go = (p: Pos) => {
      e.preventDefault();
      moveTo(p, e.shiftKey);
    };
    if (mod && e.shiftKey && k.length === 1 && '$%#@!~^'.includes(k)) {
      // Excel's format shortcuts: Ctrl+Shift+$ currency, % percent, # date, @ time, ! number, ~ automatic.
      e.preventDefault();
      const f = ({ $: 'cur', '%': 'pct', '#': 'date', '@': 'time', '!': 'num', '^': 'num', '~': undefined } as Record<string, NumFmt | undefined>)[k];
      return setFormat(f, f === 'pct' ? 0 : 2);
    }
    if (mod && !e.altKey) {
      const lower = k.toLowerCase();
      if (k.startsWith('Arrow')) {
        const d = ARROWS[k]!;
        return go(jump(sel, d[0], d[1]));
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
        setSel({ r: rows - 1, c: cols - 1 });
        return;
      }
      if (lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        return restore(undo.current, redo.current);
      }
      if (lower === 'y' || (lower === 'z' && e.shiftKey)) {
        e.preventDefault();
        return restore(redo.current, undo.current);
      }
      if (lower === 'b' || lower === 'i' || lower === 'u') {
        e.preventDefault();
        return toggle(lower);
      }
      if (k === '5') {
        e.preventDefault();
        return toggle('s');
      }
      if (lower === 'f' || lower === 'h') {
        e.preventDefault();
        return openFind(lower === 'h');
      }
      if (lower === 'd' || lower === 'r') {
        e.preventDefault();
        return fill(lower === 'd');
      }
      if (k === ';' || k === ':') {
        e.preventDefault();
        const now = new Date();
        const time = e.shiftKey || k === ':';
        return enter([[sel, time ? now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()}`]]);
      }
      if (k === ' ') {
        e.preventDefault();
        setAnchor({ r: 0, c: c0 });
        setSel({ r: rows - 1, c: c1 });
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
      if (top < sel.r - 1) return startEdit(`=SUM(${cellRef(top + 1, sel.c)}:${cellRef(sel.r - 1, sel.c)})`, false);
      let left = sel.c - 1;
      while (left >= 0 && typeof value(sel.r, left) === 'number') left--;
      return startEdit(left < sel.c - 1 ? `=SUM(${cellRef(sel.r, left + 1)}:${cellRef(sel.r, sel.c - 1)})` : '=SUM()', false);
    }
    if ((e.shiftKey && k === 'F10') || k === 'ContextMenu') {
      e.preventDefault();
      const el = grid.current?.querySelector<HTMLElement>(`[data-cell="${sel.r}:${sel.c}"]`)?.getBoundingClientRect();
      return setMenu({ x: el ? el.left + 12 : 200, y: el ? el.bottom : 200 });
    }
    if (e.shiftKey && k === ' ') {
      e.preventDefault();
      setAnchor({ r: r0, c: 0 });
      setSel({ r: r1, c: cols - 1 });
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
        return startEdit(editText(activeCell), false);
      case 'Delete':
        e.preventDefault();
        return enter(rangeCells().map((p) => [p, null]));
      case 'Backspace':
        e.preventDefault();
        enter([[sel, null]]);
        return startEdit('', true);
      case 'Escape':
        setClipOn(false);
        clip.current = null;
        return setAnchor(sel);
    }
    if (k.length === 1 && !e.altKey) {
      e.preventDefault();
      setAnchor(sel);
      startEdit(k, true);
    }
  };

  const onEditKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const k = e.key;
    if (suggestions.length) {
      if (k === 'ArrowDown' || k === 'ArrowUp') {
        e.preventDefault();
        return setAc((i) => (i + (k === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length);
      }
      if (k === 'Tab') {
        e.preventDefault();
        return acceptSuggestion(suggestions[ac % suggestions.length]!.name);
      }
    }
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
      cancelled.current = true;
      setEdit(null);
      return focusGrid();
    }
    if (edit?.fresh && k.startsWith('Arrow') && !pointable(edit.value, caret)) {
      e.preventDefault();
      const d = ARROWS[k]!;
      return commitEdit({ r: Math.max(0, sel.r + d[0]), c: Math.max(0, sel.c + d[1]) });
    }
    if (k === 'F2') {
      e.preventDefault();
      setEdit((x) => (x ? { ...x, fresh: !x.fresh } : x));
    }
    if (k === 'F4' && edit?.value.startsWith('=')) {
      // F4 cycles the reference at the caret: A1, $A$1, A$1, $A1.
      e.preventDefault();
      const m = /(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(edit.value.slice(0, caret));
      if (m) {
        const [all, dc, col, dr, row] = m;
        const nextRef = !dc && !dr ? `$${col}$${row}` : dc && dr ? `${col}$${row}` : !dc && dr ? `$${col}${row}` : `${col}${row}`;
        insertText(nextRef, caret - all.length, caret);
      }
    }
    e.stopPropagation();
  };
  const trackCaret = (el: HTMLInputElement) => setCaret(el.selectionStart ?? el.value.length);

  // Copy, cut and paste, as tab-separated text that Excel and Google Sheets understand.
  const copyOut = (cut: boolean) => {
    const cells: (Cell | undefined)[][] = [];
    const lines: string[] = [];
    for (let r = r0; r <= Math.min(r1, Math.max(used.r, r0)); r++) {
      const row: (Cell | undefined)[] = [];
      const text: string[] = [];
      for (let c = c0; c <= Math.min(c1, Math.max(used.c, c0)); c++) {
        row.push(sheetRef.current.cells[cellRef(r, c)]);
        text.push(tsvCell(shown(r, c)));
      }
      cells.push(row);
      lines.push(text.join('\t'));
    }
    const text = lines.join('\r\n');
    void writeClipboard(text);
    clip.current = { text, cells, origin: { r: r0, c: c0 }, cut };
    setClipOn(true);
  };
  const pasteIn = (text: string) => {
    const next = { ...sheetRef.current.cells };
    const norm = (t: string) => t.replace(/\r\n/g, '\n').replace(/\n$/, '');
    const internal = clip.current && norm(clip.current.text) === norm(text) ? clip.current : null;
    if (internal) {
      // From this sheet: formulas and formats move with the paste, as in Excel.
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
      if (internal.cut) {
        clip.current = null;
        setClipOn(false);
      }
    } else {
      const lines = parseDelimited(norm(text), '\t');
      lines.forEach((row, i) =>
        row.forEach((v, j) => {
          const k = cellRef(r0 + i, c0 + j);
          const cell = entered(next[k], v);
          if (cell) next[k] = cell;
          else delete next[k];
        }),
      );
      setAnchor({ r: r0, c: c0 });
      setSel({ r: r0 + Math.max(lines.length, 1) - 1, c: c0 + Math.max(...lines.map((x) => x.length), 1) - 1 });
    }
    commit(next);
  };

  useEffect(() => {
    const up = () => {
      dragging.current = null;
      pointFrom.current = null;
    };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  // Menus close on a click elsewhere or Escape.
  useEffect(() => {
    if (!menu && !pop) return;
    const close = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('.sh-menu, .sh-pop, .sh-tool')) return;
      setMenu(null);
      setPop(null);
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenu(null);
      setPop(null);
      focusGrid();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [menu, pop]);

  // Column widths: drag the edge of a column's letter; double-click fits the column to what's in it.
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
  const autofit = (c: number) => {
    const ctx = document.createElement('canvas').getContext('2d');
    const td = grid.current?.querySelector<HTMLElement>('tbody td');
    if (!ctx || !td) return;
    const cs = getComputedStyle(td);
    let w = 36;
    for (let r = 0; r <= used.r; r++) {
      const cell = sheet.cells[cellRef(r, c)];
      if (!cell?.v) continue;
      ctx.font = `${cell.i ? 'italic ' : ''}${cell.b ? '650 ' : ''}${cs.fontSize} ${cs.fontFamily}`;
      w = Math.max(w, ctx.measureText(shown(r, c)).width + 20);
    }
    onChange({ ...sheetRef.current, widths: { ...sheetRef.current.widths, [c]: Math.round(clamp(w, 36, 600)) } });
  };

  // Outlines drawn over the grid: the selection, what you copied, the fill handle's reach, and the
  // ranges a formula mentions while you type it.
  useLayoutEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const box = (rg: Range): CSSProperties | undefined => {
      const a = cv.querySelector<HTMLElement>(`[data-cell="${rg.r0}:${rg.c0}"]`);
      const b = cv.querySelector<HTMLElement>(`[data-cell="${rg.r1}:${rg.c1}"]`);
      if (!a || !b) return undefined;
      return { left: a.offsetLeft, top: a.offsetTop, width: b.offsetLeft + b.offsetWidth - a.offsetLeft, height: b.offsetTop + b.offsetHeight - a.offsetTop };
    };
    const cl = clip.current;
    const next = {
      sel: box({ r0, c0, r1: Math.min(r1, rows - 1), c1: Math.min(c1, cols - 1) }),
      refs: (edit?.value.startsWith('=') ? refsIn(edit.value).slice(0, 12) : [])
        .map((rg, i) => {
          const b = box({ r0: rg.r0, c0: rg.c0, r1: Math.min(rg.r1, rows - 1), c1: Math.min(rg.c1, cols - 1) });
          return b ? ({ ...b, ['--ref' as string]: REF_COLORS[i % REF_COLORS.length] } as CSSProperties) : undefined;
        })
        .filter((s): s is CSSProperties => !!s),
      clip: clipOn && cl ? box({ r0: cl.origin.r, c0: cl.origin.c, r1: cl.origin.r + cl.cells.length - 1, c1: cl.origin.c + (cl.cells[0]?.length ?? 1) - 1 }) : undefined,
      fill: fillTo ? box(fillTo) : undefined,
      peers: (live?.peers ?? []).flatMap((p) => {
        const b = box({ r0: Math.min(p.r, p.r2), c0: Math.min(p.c, p.c2), r1: Math.min(Math.max(p.r, p.r2), rows - 1), c1: Math.min(Math.max(p.c, p.c2), cols - 1) });
        return b ? [{ key: p.key, name: p.name, quiet: Date.now() - p.moved > 3500, style: { ...b, ['--peer' as string]: p.color } as CSSProperties }] : [];
      }),
    };
    setBoxes((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  });

  /** Dragging the small square at the selection's corner. */
  const fillDrag = (e: RPointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    let to: Range | null = null;
    const move = (ev: PointerEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-cell]');
      if (!el) return;
      const [r, c] = el.dataset.cell!.split(':').map(Number) as [number, number];
      const dr = r > r1 ? r - r1 : r < r0 ? r - r0 : 0;
      const dc = c > c1 ? c - c1 : c < c0 ? c - c0 : 0;
      if (!dr && !dc) to = null;
      else if (Math.abs(dr) >= Math.abs(dc)) to = dr > 0 ? { r0: r1 + 1, r1: r, c0, c1 } : { r0: r, r1: r0 - 1, c0, c1 };
      else to = dc > 0 ? { r0, r1, c0: c1 + 1, c1: c } : { r0, r1, c0: c, c1: c0 - 1 };
      setFillTo(to);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('sh-filling');
      setFillTo(null);
      if (to) fillSeries(to);
      focusGrid();
    };
    document.body.classList.add('sh-filling');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** A click on a cell while typing a formula puts the cell's address in it, as in Excel. */
  const pointAt = (p: Pos, extendFrom?: Pos) => {
    if (!edit) return;
    const pf = pointFrom.current;
    const ref =
      extendFrom && (extendFrom.r !== p.r || extendFrom.c !== p.c)
        ? `${cellRef(Math.min(extendFrom.r, p.r), Math.min(extendFrom.c, p.c))}:${cellRef(Math.max(extendFrom.r, p.r), Math.max(extendFrom.c, p.c))}`
        : cellRef(p.r, p.c);
    const from = pf ? pf.start : caret;
    const to = pf ? pf.end : caret;
    pointFrom.current = { start: from, end: from + ref.length, at: extendFrom ?? p };
    insertText(ref, from, to);
  };

  const ref = single ? cellRef(sel.r, sel.c) : `${cellRef(r0, c0)}:${cellRef(r1, c1)}`;
  const freeze = sheet.freeze ?? 0;

  const stats = useMemo(() => {
    if (single) return null;
    let sum = 0;
    let n = 0;
    let count = 0;
    let min = Infinity;
    let max = -Infinity;
    for (let r = r0; r <= Math.min(r1, used.r); r++)
      for (let c = c0; c <= Math.min(c1, used.c); c++) {
        const v = value(r, c);
        if (v !== null && v !== '') count++;
        if (typeof v === 'number') {
          sum += v;
          n++;
          min = Math.min(min, v);
          max = Math.max(max, v);
        }
      }
    return { sum, n, count, min, max };
  }, [single, r0, r1, c0, c1, value, used]);
  const statFmt = (n: number) => formatValue(n, activeCell?.f && activeCell.f !== 'text' ? activeCell.f : undefined, activeCell?.d);

  const fxList = useMemo(() => {
    const q = fxQ.trim().toUpperCase();
    return FUNCTIONS.filter((f) => !q || f.name.includes(q) || f.desc.toUpperCase().includes(q));
  }, [fxQ]);
  const insertFunction = (name: string) => {
    setPop(null);
    setFxQ('');
    if (edit?.value.startsWith('=')) return insertText(`${name}(`, caret, caret);
    setAnchor(sel);
    cancelled.current = false;
    setEdit({ value: `=${name}(`, fresh: false });
  };

  const cellStyle = (cell?: Cell): CSSProperties | undefined => {
    if (!cell || (!cell.bg && !cell.fg && !cell.a)) return undefined;
    return { background: cell.bg, color: cell.fg, textAlign: cell.a ? ({ l: 'left', c: 'center', r: 'right' } as const)[cell.a] : undefined };
  };
  const curFmt = activeCell?.v ? fmtOf(activeCell) : activeCell?.f;

  const tool = (label: string, onClick: () => void, children: ReactNode, opts: { on?: boolean; keys?: string } = {}) => (
    <button
      type="button"
      className={`sh-btn ${opts.on ? 'on' : ''}`}
      title={opts.keys ? `${label} (${opts.keys})` : label}
      aria-label={label}
      aria-pressed={opts.on}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (edit) commitEdit();
        onClick();
        focusGrid();
      }}
    >
      {children}
    </button>
  );
  const popBtn = (which: 'fmt' | 'bg' | 'fg' | 'fx', label: string, children: ReactNode, wide = false) => (
    <button
      type="button"
      className={`sh-btn ${wide ? 'wide' : ''} ${pop === which ? 'on' : ''}`}
      title={label}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={pop === which}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (edit && which !== 'fx') commitEdit();
        setPop(pop === which ? null : which);
      }}
    >
      {children}
    </button>
  );
  const menuItem = (label: string, run: () => void, keys?: string) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setMenu(null);
        run();
        focusGrid();
      }}
    >
      <span>{label}</span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
  const pick = (run: () => void) => () => {
    setPop(null);
    run();
    focusGrid();
  };
  const nRows = r1 - r0 + 1;
  const nCols = c1 - c0 + 1;
  const hintAt = (): CSSProperties => {
    const host = edit && !edit.inBar ? canvas.current?.querySelector<HTMLElement>(`[data-cell="${sel.r}:${sel.c}"]`) : null;
    return host ? { left: host.offsetLeft, top: host.offsetTop + host.offsetHeight + 4 } : { left: 56, top: (grid.current?.scrollTop ?? 0) + 34 };
  };

  return (
    <div className="sheet">
      <div className="sh-tools" role="toolbar" aria-label="Sheet tools">
        {tool('Undo', () => restore(undo.current, redo.current), <Undo2 size={15} strokeWidth={1.8} />, { keys: 'Ctrl+Z' })}
        {tool('Redo', () => restore(redo.current, undo.current), <Redo2 size={15} strokeWidth={1.8} />, { keys: 'Ctrl+Y' })}
        <span className="sh-sep" />
        <div className="sh-tool">
          {popBtn(
            'fmt',
            'Number format',
            <>
              {formatLabel(curFmt)}
              <ChevronDown size={13} strokeWidth={2} />
            </>,
            true,
          )}
          {pop === 'fmt' && (
            <div className="sh-pop fmt" role="menu">
              {FORMATS.map((f) => (
                <button key={f.label} type="button" role="menuitemradio" aria-checked={curFmt === f.f} className={curFmt === f.f ? 'on' : ''} onClick={pick(() => setFormat(f.f, f.d))}>
                  <span>{f.label}</span>
                  <span className="sh-eg">{f.example}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {tool('Fewer decimal places', () => decimals(-1), <DecimalsArrowLeft size={15} strokeWidth={1.8} />)}
        {tool('More decimal places', () => decimals(1), <DecimalsArrowRight size={15} strokeWidth={1.8} />)}
        <span className="sh-sep" />
        {tool('Bold', () => toggle('b'), <Bold size={15} strokeWidth={2.1} />, { on: !!activeCell?.b, keys: 'Ctrl+B' })}
        {tool('Italic', () => toggle('i'), <Italic size={15} strokeWidth={1.9} />, { on: !!activeCell?.i, keys: 'Ctrl+I' })}
        {tool('Underline', () => toggle('u'), <Underline size={15} strokeWidth={1.9} />, { on: !!activeCell?.u, keys: 'Ctrl+U' })}
        {tool('Strikethrough', () => toggle('s'), <Strikethrough size={15} strokeWidth={1.9} />, { on: !!activeCell?.s, keys: 'Ctrl+5' })}
        <div className="sh-tool">
          {popBtn(
            'fg',
            'Text colour',
            <>
              <Baseline size={15} strokeWidth={1.9} />
              <i className="sh-swatch" style={{ background: activeCell?.fg ?? 'var(--text)' }} />
            </>,
          )}
          {pop === 'fg' && (
            <div className="sh-pop colors" role="menu" aria-label="Text colour">
              {INKS.map((c, i) => (
                <button key={c} type="button" title={i === 0 ? 'Automatic' : c} aria-label={i === 0 ? 'Automatic' : c} style={{ background: c }} onClick={pick(() => restyle((x) => ({ ...x, fg: i === 0 ? undefined : c })))} />
              ))}
            </div>
          )}
        </div>
        <div className="sh-tool">
          {popBtn(
            'bg',
            'Fill colour',
            <>
              <PaintBucket size={15} strokeWidth={1.8} />
              <i className="sh-swatch" style={{ background: activeCell?.bg ?? 'transparent' }} />
            </>,
          )}
          {pop === 'bg' && (
            <div className="sh-pop colors" role="menu" aria-label="Fill colour">
              <button type="button" className="none" title="No fill" aria-label="No fill" onClick={pick(() => restyle((x) => ({ ...x, bg: undefined })))} />
              {FILLS.map((c) => (
                <button key={c} type="button" title={c} aria-label={c} style={{ background: c }} onClick={pick(() => restyle((x) => ({ ...x, bg: c })))} />
              ))}
            </div>
          )}
        </div>
        <span className="sh-sep" />
        {tool('Align left', () => restyle((c) => ({ ...c, a: c.a === 'l' ? undefined : 'l' })), <AlignLeft size={15} strokeWidth={1.8} />, { on: activeCell?.a === 'l' })}
        {tool('Centre', () => restyle((c) => ({ ...c, a: c.a === 'c' ? undefined : 'c' })), <AlignCenter size={15} strokeWidth={1.8} />, { on: activeCell?.a === 'c' })}
        {tool('Align right', () => restyle((c) => ({ ...c, a: c.a === 'r' ? undefined : 'r' })), <AlignRight size={15} strokeWidth={1.8} />, { on: activeCell?.a === 'r' })}
        {tool('Wrap text', () => toggle('w'), <WrapText size={15} strokeWidth={1.8} />, { on: !!activeCell?.w })}
        <span className="sh-sep" />
        {tool('Sort A to Z', () => sortRows(false), <ArrowDownAZ size={15} strokeWidth={1.8} />)}
        {tool('Sort Z to A', () => sortRows(true), <ArrowUpZA size={15} strokeWidth={1.8} />)}
        {tool(freeze ? 'Unfreeze the top row' : 'Freeze the top row', () => commit(sheetRef.current.cells, { freeze: freeze ? 0 : 1 }), <Snowflake size={15} strokeWidth={1.8} />, { on: !!freeze })}
        {tool('Clear formatting', clearFormats, <Eraser size={15} strokeWidth={1.8} />)}
        <span className="sh-gap" />
        {tool('Find and replace', () => (find ? setFind(null) : openFind(false)), <Search size={15} strokeWidth={1.8} />, { on: !!find, keys: 'Ctrl+F' })}
        <div className="sh-tool">
          {popBtn(
            'fx',
            'Insert a function',
            <>
              <span className="sh-fx-ic">fx</span> Functions
            </>,
            true,
          )}
          {pop === 'fx' && (
            <div className="sh-pop fx" role="dialog" aria-label="Insert a function">
              <input
                autoFocus
                className="sh-fx-q"
                placeholder={`Search ${FUNCTIONS.length} functions`}
                value={fxQ}
                onChange={(e) => setFxQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && fxList[0]) insertFunction(fxList[0].name);
                  if (e.key === 'Escape') setPop(null);
                }}
              />
              <div className="sh-fx-list">
                {fxList.map((f) => (
                  <button key={f.name} type="button" onClick={() => insertFunction(f.name)}>
                    <b>
                      {f.name}
                      <span>({f.args})</span>
                    </b>
                    <span>{f.desc}</span>
                    <em>{f.cat}</em>
                  </button>
                ))}
                {!fxList.length && <p className="sh-none">No function matches that.</p>}
              </div>
            </div>
          )}
        </div>
      </div>

      {find && (
        <div className="sh-find" role="search">
          <Search size={14} strokeWidth={1.8} />
          <input
            ref={findInput}
            placeholder="Find in sheet"
            value={find.q}
            onChange={(e) => setFind({ ...find, q: e.target.value, i: 0 })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const here = matches[find.i] && matches[find.i]!.r === sel.r && matches[find.i]!.c === sel.c;
                goMatch(e.shiftKey ? find.i - 1 : here ? find.i + 1 : find.i);
              }
              if (e.key === 'Escape') {
                setFind(null);
                focusGrid();
              }
            }}
          />
          <span className="sh-count">{find.q ? (matches.length ? `${find.i + 1} of ${matches.length}` : 'No matches') : ''}</span>
          <button type="button" className="sh-btn" title="Previous (Shift+Enter)" aria-label="Previous match" onClick={() => goMatch(find.i - 1)} disabled={!matches.length}>
            <ChevronUp size={15} strokeWidth={1.9} />
          </button>
          <button type="button" className="sh-btn" title="Next (Enter)" aria-label="Next match" onClick={() => goMatch(find.i + 1)} disabled={!matches.length}>
            <ChevronDown size={15} strokeWidth={1.9} />
          </button>
          {find.replace ? (
            <>
              <input placeholder="Replace with" value={find.rep} onChange={(e) => setFind({ ...find, rep: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && replaceOne()} />
              <button type="button" className="sh-text-btn" onClick={replaceOne} disabled={!matches.length}>
                Replace
              </button>
              <button type="button" className="sh-text-btn" onClick={replaceAll} disabled={!matches.length}>
                Replace all
              </button>
            </>
          ) : (
            <button type="button" className="sh-text-btn" onClick={() => setFind({ ...find, replace: true })}>
              Replace
            </button>
          )}
          <button
            type="button"
            className="sh-btn"
            aria-label="Close find"
            title="Close (Esc)"
            onClick={() => {
              setFind(null);
              focusGrid();
            }}
          >
            <X size={15} strokeWidth={1.9} />
          </button>
        </div>
      )}

      <div className="sheet-bar">
        <span className="sheet-ref">{ref}</span>
        <span className="sheet-fx">fx</span>
        <input
          ref={bar}
          className="sheet-formula"
          value={edit ? edit.value : editText(activeCell)}
          onFocus={() => {
            if (edit) return;
            cancelled.current = false;
            setEdit({ value: editText(activeCell), fresh: false, inBar: true });
          }}
          onChange={(e) => {
            setEdit({ value: e.target.value, fresh: false, inBar: true });
            trackCaret(e.target);
            setAc(0);
            pointFrom.current = null;
          }}
          onSelect={(e) => trackCaret(e.currentTarget)}
          onKeyDown={onEditKey}
          onBlur={() => edit?.inBar && !dragging.current && commitEdit()}
          aria-label="Formula"
          spellCheck={false}
        />
      </div>

      <div className="sheet-grid" ref={grid} tabIndex={0} onKeyDown={onKey} role="grid" aria-label="Spreadsheet" aria-rowcount={rows} aria-colcount={cols}>
        <div className="sh-canvas" ref={canvas} style={{ width: 48 + Array.from({ length: cols }, (_, c) => width(c)).reduce((a, b) => a + b, 0) }}>
          <table>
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
                      if (e.button !== 0) return;
                      e.preventDefault();
                      if (edit) commitEdit();
                      if (e.shiftKey) setSel({ r: rows - 1, c });
                      else {
                        setAnchor({ r: 0, c });
                        setSel({ r: rows - 1, c });
                      }
                      focusGrid();
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!(c >= c0 && c <= c1 && wholeCols)) {
                        setAnchor({ r: 0, c });
                        setSel({ r: rows - 1, c });
                      }
                      setMenu({ x: e.clientX, y: e.clientY });
                    }}
                  >
                    {colName(c)}
                    <span className="col-grip" title="Drag to resize. Double-click to fit." onPointerDown={resize(c)} onDoubleClick={() => autofit(c)} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rows }, (_, r) => (
                <tr key={r} style={{ height: ROW_H }} className={r < freeze ? 'frozen' : undefined}>
                  <th
                    className={r >= r0 && r <= r1 ? 'on' : ''}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      if (edit) commitEdit();
                      if (e.shiftKey) setSel({ r, c: cols - 1 });
                      else {
                        setAnchor({ r, c: 0 });
                        setSel({ r, c: cols - 1 });
                      }
                      focusGrid();
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!(r >= r0 && r <= r1 && wholeRows)) {
                        setAnchor({ r, c: 0 });
                        setSel({ r, c: cols - 1 });
                      }
                      setMenu({ x: e.clientX, y: e.clientY });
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
                      inRange(r, c) && !single ? 'in' : '',
                      isActive ? 'active' : '',
                      typeof v === 'number' || typeof v === 'boolean' ? 'num' : '',
                      typeof v === 'boolean' ? 'bool' : '',
                      v instanceof FErr ? 'err' : '',
                      cell?.b ? 'b' : '',
                      cell?.i ? 'i' : '',
                      cell?.u ? 'u' : '',
                      cell?.s ? 's' : '',
                      cell?.w ? 'w' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <td
                        key={c}
                        data-cell={`${r}:${c}`}
                        className={cls}
                        style={cellStyle(cell)}
                        title={v instanceof FErr ? v.code : undefined}
                        onMouseDown={(e) => {
                          if (editing) return;
                          if (e.button === 2) {
                            if (!inRange(r, c)) {
                              setSel({ r, c });
                              setAnchor({ r, c });
                            }
                            return;
                          }
                          e.preventDefault();
                          if (edit && pointable(edit.value, caret) && !(r === sel.r && c === sel.c)) {
                            dragging.current = 'point';
                            pointFrom.current = null;
                            pointAt({ r, c });
                            return;
                          }
                          if (edit) commitEdit();
                          dragging.current = 'select';
                          if (e.shiftKey) setSel({ r, c });
                          else {
                            setSel({ r, c });
                            setAnchor({ r, c });
                          }
                          focusGrid();
                        }}
                        onMouseEnter={() => {
                          if (dragging.current === 'select') setSel({ r, c });
                          else if (dragging.current === 'point' && pointFrom.current) pointAt({ r, c }, pointFrom.current.at);
                        }}
                        onDoubleClick={() => startEdit(editText(cell), false)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          if (edit) commitEdit();
                          setMenu({ x: e.clientX, y: e.clientY });
                        }}
                      >
                        {editing ? (
                          <input
                            ref={input}
                            className="cell-input"
                            value={edit.value}
                            style={{ textAlign: cell?.a ? ({ l: 'left', c: 'center', r: 'right' } as const)[cell.a] : undefined }}
                            onChange={(e) => {
                              setEdit({ ...edit, value: e.target.value });
                              trackCaret(e.target);
                              setAc(0);
                              pointFrom.current = null;
                            }}
                            onSelect={(e) => trackCaret(e.currentTarget)}
                            onKeyDown={onEditKey}
                            onBlur={() => !dragging.current && commitEdit()}
                            spellCheck={false}
                          />
                        ) : (
                          shown(r, c)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>

          {boxes.refs.map((s, i) => (
            <div key={i} className="sh-ref-box" style={s} />
          ))}
          {boxes.clip && <div className="sh-clip-box" style={boxes.clip} />}
          {boxes.peers.map((p) => (
            <div key={p.key} className={`sh-peer-box ${p.quiet ? 'quiet' : ''}`} style={p.style}>
              <span className="sh-peer-flag">{p.name}</span>
            </div>
          ))}
          {boxes.fill && <div className="sh-fill-box" style={boxes.fill} />}
          {boxes.sel && !edit && (
            <div className={`sh-sel-box ${single ? 'one' : ''}`} style={boxes.sel}>
              <span className="sh-fill-dot" title="Drag to fill" onPointerDown={fillDrag} />
            </div>
          )}

          {edit && (suggestions.length > 0 || callFn) && (
            <div className="sh-hint" style={hintAt()}>
              {suggestions.length > 0 ? (
                <div className="sh-ac" role="listbox" aria-label="Functions">
                  {suggestions.map((f, i) => (
                    <button
                      key={f.name}
                      type="button"
                      role="option"
                      aria-selected={i === ac % suggestions.length}
                      className={i === ac % suggestions.length ? 'on' : ''}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        acceptSuggestion(f.name);
                      }}
                    >
                      <b>{f.name}</b>
                      <span>{f.desc}</span>
                    </button>
                  ))}
                  <p className="sh-ac-foot">Tab to use</p>
                </div>
              ) : callFn && call ? (
                <div className="sh-sig">
                  <code>
                    {callFn.name}(
                    {callFn.args.split(/,\s*/).map((a, i, all) => (
                      <span key={i}>
                        {i === Math.min(call.arg, all.length - 1) ? <b>{a}</b> : a}
                        {i < all.length - 1 ? ', ' : ''}
                      </span>
                    ))}
                    )
                  </code>
                  <span>{callFn.desc}</span>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <div className="sheet-foot">
        {stats ? (
          <span>
            {stats.n > 0 && (
              <>
                Sum <b>{statFmt(stats.sum)}</b> · Average <b>{statFmt(stats.sum / stats.n)}</b> · Min <b>{statFmt(stats.min)}</b> · Max <b>{statFmt(stats.max)}</b> ·{' '}
              </>
            )}
            Count <b>{stats.count}</b>
          </span>
        ) : (
          <span className="sheet-hint">Type = for a formula · Drag the corner square to fill · Right-click for more · Ctrl+/ for all shortcuts</span>
        )}
      </div>

      {menu && (
        <div className="sh-menu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.min(menu.y, window.innerHeight - 440) }}>
          {menuItem('Cut', () => copyOut(true), 'Ctrl+X')}
          {menuItem('Copy', () => copyOut(false), 'Ctrl+C')}
          {menuItem('Paste', () => void readClipboard().then(pasteIn), 'Ctrl+V')}
          <hr />
          {!wholeCols && menuItem(nRows > 1 ? `Insert ${nRows} rows above` : 'Insert row above', () => shiftRows(r0, nRows))}
          {!wholeCols && menuItem(nRows > 1 ? `Insert ${nRows} rows below` : 'Insert row below', () => shiftRows(r1 + 1, nRows))}
          {!wholeRows && menuItem(nCols > 1 ? `Insert ${nCols} columns left` : 'Insert column left', () => shiftCols(c0, nCols))}
          {!wholeRows && menuItem(nCols > 1 ? `Insert ${nCols} columns right` : 'Insert column right', () => shiftCols(c1 + 1, nCols))}
          {!wholeCols &&
            menuItem(nRows > 1 ? `Delete ${nRows} rows` : 'Delete row', () => {
              shiftRows(r0, -nRows);
              moveTo({ r: r0, c: c0 });
            })}
          {!wholeRows &&
            menuItem(nCols > 1 ? `Delete ${nCols} columns` : 'Delete column', () => {
              shiftCols(c0, -nCols);
              moveTo({ r: r0, c: c0 });
            })}
          <hr />
          {menuItem('Sort A to Z', () => sortRows(false))}
          {menuItem('Sort Z to A', () => sortRows(true))}
          <hr />
          {menuItem('Clear contents', clearContents, 'Delete')}
          {menuItem('Clear formatting', clearFormats)}
        </div>
      )}
    </div>
  );
}

/** The sheet's cells for exporting: what Excel needs to rebuild it, and plain text for CSV. */
export function sheetExport(sheet: Sheet) {
  const get = computeAll((r, c) => rawOf(sheet.cells[cellRef(r, c)]), { rows: Math.max(sheet.rows, 1), cols: Math.max(sheet.cols, 1) });
  let mr = -1;
  let mc = -1;
  for (const k of Object.keys(sheet.cells)) {
    const p = parseRef(k);
    const cell = sheet.cells[k];
    if (p && (cell?.v || hasStyle(cell))) {
      mr = Math.max(mr, p.r);
      mc = Math.max(mc, p.c);
    }
  }
  type Out = { v: string | number | boolean | null; f?: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean; fmt?: string; a?: 'l' | 'c' | 'r'; w?: boolean; bg?: string; fg?: string };
  const rows: Out[][] = [];
  const csv: string[] = [];
  for (let r = 0; r <= mr; r++) {
    const row: Out[] = [];
    const line: string[] = [];
    for (let c = 0; c <= mc; c++) {
      const cell = sheet.cells[cellRef(r, c)];
      const v = cell?.v ? get(r, c) : null;
      const fmt = cell?.v ? fmtOf(cell) : cell?.f;
      const out: Out = { v: v instanceof FErr ? v.code : v };
      if (cell?.v?.startsWith('=') && cell.v.length > 1) out.f = cell.v.slice(1);
      if (cell) {
        if (cell.b) out.b = true;
        if (cell.i) out.i = true;
        if (cell.u) out.u = true;
        if (cell.s) out.s = true;
        if (cell.a) out.a = cell.a;
        if (cell.w) out.w = true;
        if (cell.bg) out.bg = cell.bg;
        if (cell.fg) out.fg = cell.fg;
        const code = excelCode(fmt, cell.d);
        if (code) out.fmt = code;
      }
      row.push(out);
      const s = cell?.v ? formatValue(v, fmt, cell.d) : '';
      line.push(/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    }
    rows.push(row);
    csv.push(line.join(','));
  }
  return { xlsx: { rows, widths: Array.from({ length: mc + 1 }, (_, c) => sheet.widths[c] ?? DEFAULT_W), freeze: sheet.freeze ? 1 : 0 }, csv: csv.join('\r\n') };
}

export { literal };
