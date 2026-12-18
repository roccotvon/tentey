import { newSheet, type Cell, type NumFmt, type Sheet } from '@/lib/docs';
import { cellRef, fromSerial, parseInput, shiftFormula } from '@/lib/formula';

/** The number formats a cell can have, as the Format menu lists them. */
export const FORMATS: { f: NumFmt | undefined; label: string; example: string; d?: number }[] = [
  { f: undefined, label: 'Automatic', example: '1234.5' },
  { f: 'num', label: 'Number', example: '1,234.50', d: 2 },
  { f: 'cur', label: 'Currency', example: '$1,234.50', d: 2 },
  { f: 'pct', label: 'Percent', example: '12.5%', d: 1 },
  { f: 'date', label: 'Date', example: 'Dec 16, 2026' },
  { f: 'time', label: 'Time', example: '3:30 PM' },
  { f: 'dt', label: 'Date and time', example: 'Dec 16, 2026 3:30 PM' },
  { f: 'text', label: 'Plain text', example: 'As typed' },
];
export const formatLabel = (f?: NumFmt) => FORMATS.find((x) => x.f === f)?.label ?? 'Automatic';

/** Everything about a cell except its value. */
export const STYLE_KEYS = ['b', 'i', 'u', 's', 'a', 'f', 'd', 'bg', 'fg', 'w'] as const;
export const hasStyle = (c?: Cell) => !!c && STYLE_KEYS.some((k) => c[k] !== undefined);
export const styleOf = (c?: Cell): Omit<Cell, 'v'> => {
  const out: Omit<Cell, 'v'> = {};
  if (c) for (const k of STYLE_KEYS) if (c[k] !== undefined) (out as Record<string, unknown>)[k] = c[k];
  return out;
};

/** Fill and text colours to pick from: quiet tints that print well. */
export const FILLS = ['#f1f1ef', '#e2e2de', '#fbf1c7', '#ddf0d8', '#fadcd9', '#fde4cc', '#ebe2f5', '#f8deeb'];
export const INKS = ['#111110', '#6b6b66', '#a3a39e', '#a16207', '#15803d', '#b91c1c', '#c2410c', '#7e22ce', '#be185d'];

/** What a typed entry becomes in a cell that already looks a certain way. */
export function entered(cur: Cell | undefined, text: string): Cell | null {
  const style = styleOf(cur);
  if (text === '') return Object.keys(style).length ? { ...style, v: '' } : null;
  if ((text.startsWith('=') && text.length > 1) || cur?.f === 'text') return { ...style, v: text };
  const p = parseInput(text);
  if (typeof p.v === 'number') {
    // A plain number typed into a percent cell means that many percent, as in Excel.
    const n = !p.f && cur?.f === 'pct' && !/%$/.test(text.trim()) ? p.v / 100 : p.v;
    const next: Cell = { ...style, v: String(n) };
    if (p.f) {
      next.f = p.f;
      if (p.d !== undefined) next.d = p.d;
      else delete next.d;
    }
    return next;
  }
  if (typeof p.v === 'boolean') return { ...style, v: p.v ? 'TRUE' : 'FALSE' };
  return { ...style, v: text };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** The text you edit for a cell: dates as 12/16/2026, percents as 15%, formulas as typed. */
export function editText(cell?: Cell): string {
  const v = cell?.v ?? '';
  if (!v || v.startsWith('=') || !cell?.f) return v;
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  if (cell.f === 'pct') return `${Math.round(n * 100 * 1e9) / 1e9}%`;
  if (cell.f === 'date' || cell.f === 'time' || cell.f === 'dt') {
    const d = fromSerial(n);
    const date = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    const h = d.getHours();
    const time = `${h % 12 || 12}:${pad(d.getMinutes())}${d.getSeconds() ? `:${pad(d.getSeconds())}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
    return cell.f === 'date' ? date : cell.f === 'time' ? time : `${date} ${time}`;
  }
  return v;
}

/* ---------- Excel number format codes, both ways ---------- */

const zeros = (d = 0) => (d > 0 ? `.${'0'.repeat(d)}` : '');
export function excelCode(f?: NumFmt, d?: number): string | undefined {
  switch (f) {
    case 'num':
      return `#,##0${zeros(d ?? 2)}`;
    case 'cur':
      return `"$"#,##0${zeros(d ?? 2)}`;
    case 'pct':
      return `0${zeros(d ?? 0)}%`;
    case 'date':
      return 'm/d/yyyy';
    case 'time':
      return 'h:mm AM/PM';
    case 'dt':
      return 'm/d/yyyy h:mm';
    case 'text':
      return '@';
    default:
      return undefined;
  }
}
export function fromExcelCode(code?: string): { f?: NumFmt; d?: number } {
  if (!code || code === 'General') return {};
  const main = code.split(';')[0]!.replace(/"[^"]*"/g, (q) => (/[$€£¥]/.test(q) ? '$' : '')).replace(/\[[^\]]*\]/g, (b) => (/[$€£¥]/.test(b) ? '$' : ''));
  const decimals = (/\.(0+)/.exec(main)?.[1] ?? '').length;
  if (main === '@') return { f: 'text' };
  const hasDate = /[dy]/i.test(main) || /m{3,}/i.test(main) || /(^|[^h:])m+[/-]|[/-]m+/i.test(main);
  const hasTime = /h|s{1,2}(?![a-z])|am\/pm/i.test(main);
  if (hasDate && hasTime) return { f: 'dt' };
  if (hasDate) return { f: 'date' };
  if (hasTime) return { f: 'time' };
  if (main.includes('%')) return { f: 'pct', d: decimals };
  if (/[$€£¥]/.test(main)) return { f: 'cur', d: decimals };
  if (/[#0]/.test(main)) return { f: 'num', d: decimals };
  return {};
}

/* ---------- Opening Excel and CSV files ---------- */

type Imported = Awaited<ReturnType<typeof window.tentey.docs.importFile>>;

/** A file you opened, as Tentey sheets: one per sheet in the workbook. */
/** A file's name without its extension: "Budget.xlsx" is "Budget". */
const bare = (name: string) => name.replace(/\.(xlsx|xlsm|csv|tsv|txt)$/i, '');

export function sheetsFromImport(res: Exclude<Imported, null | { error: string }>): Sheet[] {
  if (res.kind !== 'xlsx') {
    const s = newSheet();
    s.title = bare(res.name);
    const rows = parseDelimited(res.text, res.kind === 'tsv' ? '\t' : sniff(res.text));
    rows.forEach((row, r) =>
      row.forEach((text, c) => {
        const cell = entered(undefined, text);
        if (cell) s.cells[cellRef(r, c)] = cell;
      }),
    );
    fit(s, rows.length, Math.max(0, ...rows.map((r) => r.length)));
    return [s];
  }
  return res.sheets.map((sh) => {
    const s = newSheet();
    s.title = res.sheets.length > 1 ? `${bare(res.name)}, ${sh.name}` : bare(res.name);
    let mr = 0;
    let mc = 0;
    for (const x of sh.cells) {
      const st = x.st ?? {};
      const fmt = fromExcelCode(st.fmt);
      let v = '';
      if (x.f) v = `=${x.from ? shiftFormula(`=${x.f}`, x.r - x.from.r, x.c - x.from.c).slice(1) : x.f}`;
      else if (typeof x.v === 'number') v = String(x.v);
      else if (typeof x.v === 'boolean') v = x.v ? 'TRUE' : 'FALSE';
      else if (x.v !== null) v = x.v;
      const cell: Cell = { v };
      if (st.b) cell.b = true;
      if (st.i) cell.i = true;
      if (st.u) cell.u = true;
      if (st.s) cell.s = true;
      if (st.a) cell.a = st.a;
      if (st.w) cell.w = true;
      if (st.bg) cell.bg = st.bg;
      if (st.fg && st.fg !== '#000000') cell.fg = st.fg;
      if (fmt.f) cell.f = fmt.f;
      if (fmt.d !== undefined && (fmt.f === 'num' || fmt.f === 'cur' || fmt.f === 'pct')) cell.d = fmt.d;
      if (!cell.v && !hasStyle(cell)) continue;
      s.cells[cellRef(x.r, x.c)] = cell;
      mr = Math.max(mr, x.r + 1);
      mc = Math.max(mc, x.c + 1);
    }
    s.widths = { ...sh.widths };
    if (sh.freeze) s.freeze = 1;
    fit(s, mr, mc);
    return s;
  });
}

const fit = (s: Sheet, rows: number, cols: number) => {
  s.rows = Math.max(100, rows + 50);
  s.cols = Math.min(702, Math.max(26, cols + 4));
};

/** Commas or semicolons, whichever the file uses. */
function sniff(text: string): string {
  const head = text.slice(0, 2000).split(/\r?\n/).slice(0, 5).join('\n');
  const count = (ch: string) => head.split(ch).length;
  return count(';') > count(',') ? ';' : count('\t') > count(',') ? '\t' : ',';
}

/** Rows of a CSV or tab-separated text, with quoted fields. */
export function parseDelimited(text: string, sep: string): string[][] {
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
    else if (ch === sep) {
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
