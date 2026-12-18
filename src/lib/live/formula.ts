/**
 * Spreadsheet formulas, the Excel way: =A1+B2*2, =SUM(A1:A10), =IF(B2>100,"Over","OK"),
 * =VLOOKUP(A2,F:G,2,FALSE) style lookups, SUMIFS with criteria like ">100", dates as
 * Excel serial numbers (1900 system), text joined with &. References like $A$1 stay put when
 * copied or filled; A1 moves with the cell. Errors read like Excel's (#DIV/0!, #N/A, #REF!,
 * #NAME?, #NUM!, #VALUE!). Text comparisons ignore case, as in Excel.
 */

/** How a sheet cell's number shows (the desktop's lib/docs NumFmt). This file is a copy of the desktop's lib/formula.ts. */
export type NumFmt = 'num' | 'cur' | 'pct' | 'date' | 'time' | 'dt' | 'text';

export type Val = number | string | boolean;

/** An error value, shown as its code. */
export class FErr {
  code: string;
  constructor(code: string) {
    this.code = code;
  }
  toString() {
    return this.code;
  }
}

/** One cell's value; null is an empty cell. */
type Cellv = Val | FErr | null;

/**
 * A block of cells that keeps its shape (h rows by w columns, empty cells as null). r0 and c0
 * say where it sits on the sheet, or are -1 when the block was worked out rather than read.
 */
class Rng {
  h: number;
  w: number;
  cells: Cellv[];
  r0: number;
  c0: number;
  constructor(h: number, w: number, cells: Cellv[], r0 = -1, c0 = -1) {
    this.h = h;
    this.w = w;
    this.cells = cells;
    this.r0 = r0;
    this.c0 = c0;
  }
  at(r: number, c: number): Cellv {
    return this.cells[r * this.w + c] ?? null;
  }
  /** Part of this block, still tied to the sheet when this one is. */
  sub(r: number, c: number, h: number, w: number): Rng {
    const cells: Cellv[] = [];
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) cells.push(this.at(r + i, c + j));
    return new Rng(h, w, cells, this.r0 < 0 ? -1 : this.r0 + r, this.c0 < 0 ? -1 : this.c0 + c);
  }
}

/** What an expression works out to: a value, an error, or a block of cells. */
type V = Val | FErr | Rng;

const isErr = (v: unknown): v is FErr => v instanceof FErr;
const eVal = () => new FErr('#VALUE!');
const eNA = () => new FErr('#N/A');
const eNum = () => new FErr('#NUM!');
const eRef = () => new FErr('#REF!');
const eDiv = () => new FErr('#DIV/0!');
const fin = (n: number): number | FErr => (Number.isFinite(n) ? n : eNum());

/** Whole-column and whole-row references (A:A, 1:1) stop here unless the caller says otherwise. */
const DEF_ROWS = 2000;
const DEF_COLS = 702;

/* ---------- references ---------- */

export const colName = (c: number) => {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
export const colIndex = (s: string) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
export const cellRef = (r: number, c: number) => `${colName(c)}${r + 1}`;
export function parseRef(ref: string): { r: number; c: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref);
  return m ? { r: Number(m[2]) - 1, c: colIndex(m[1]!) } : null;
}

/** Moves the relative references in a formula, for copy, paste and fill (Ctrl+D, Ctrl+R). Whole columns (A:A) and rows (1:1) move too. */
export function shiftFormula(raw: string, dr: number, dc: number): string {
  if (!raw.startsWith('=')) return raw;
  let out = '';
  let inStr = false;
  const re = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\w(])/y;
  const cols = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\w(])/y;
  const rows = /(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\w.])/y;
  for (let i = 0; i < raw.length; ) {
    const ch = raw[i]!;
    if (ch === '"') {
      inStr = !inStr;
      out += ch;
      i++;
      continue;
    }
    const prev = raw[i - 1] ?? '';
    if (!inStr && !/[A-Za-z0-9_.]/.test(prev)) {
      cols.lastIndex = i;
      const mc = cols.exec(raw);
      if (mc) {
        const [all, d1, a, d2, b] = mc;
        const ca = d1 ? colIndex(a!) : colIndex(a!) + dc;
        const cb = d2 ? colIndex(b!) : colIndex(b!) + dc;
        out += ca < 0 || cb < 0 ? '#REF!' : `${d1}${colName(ca)}:${d2}${colName(cb)}`;
        i += all.length;
        continue;
      }
      rows.lastIndex = i;
      const mr = rows.exec(raw);
      if (mr) {
        const [all, d1, a, d2, b] = mr;
        const ra = d1 ? Number(a) : Number(a) + dr;
        const rb = d2 ? Number(b) : Number(b) + dr;
        out += ra < 1 || rb < 1 ? '#REF!' : `${d1}${ra}:${d2}${rb}`;
        i += all.length;
        continue;
      }
      re.lastIndex = i;
      const m = re.exec(raw);
      if (m) {
        const [all, dCol, col, dRow, row] = m;
        const c = dCol ? colIndex(col!) : colIndex(col!) + dc;
        const r = dRow ? Number(row) - 1 : Number(row) - 1 + dr;
        out += c < 0 || r < 0 ? '#REF!' : `${dCol}${colName(c)}${dRow}${r + 1}`;
        i += all.length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

const MAX_ROW = 1048575;
const MAX_COL = 16383;

/**
 * The cell ranges a formula mentions, so the sheet can outline them while editing. Single
 * references come back as 1x1 ranges; whole columns and rows run to Excel's last row or column.
 */
export function refsIn(raw: string): { r0: number; c0: number; r1: number; c1: number }[] {
  const out: { r0: number; c0: number; r1: number; c1: number }[] = [];
  if (!raw.startsWith('=')) return out;
  const re =
    /"[^"]*"?|(\$?[A-Za-z]{1,3}\$?\d{1,7})(?::(\$?[A-Za-z]{1,3}\$?\d{1,7}))?(?![\w(])|(\$?[A-Za-z]{1,3}):(\$?[A-Za-z]{1,3})(?![\w(])|(\$?\d{1,7}):(\$?\d{1,7})(?![\w.])|[A-Za-z_][\w.]*|\d+(?:\.\d*)?(?:e[+-]?\d+)?/gi;
  const push = (ra: number, ca: number, rb: number, cb: number) =>
    out.push({ r0: Math.min(ra, rb), c0: Math.min(ca, cb), r1: Math.max(ra, rb), c1: Math.max(ca, cb) });
  for (const m of raw.slice(1).matchAll(re)) {
    if (m[1]) {
      const a = parseRef(m[1])!;
      const b = m[2] ? parseRef(m[2])! : a;
      push(a.r, a.c, b.r, b.c);
    } else if (m[3] && m[4]) {
      push(0, colIndex(m[3].replace('$', '')), MAX_ROW, colIndex(m[4].replace('$', '')));
    } else if (m[5] && m[6]) {
      const a = Number(m[5].replace('$', '')) - 1;
      const b = Number(m[6].replace('$', '')) - 1;
      if (a >= 0 && b >= 0) push(a, 0, b, MAX_COL);
    }
  }
  return out;
}

/* ---------- tokens ---------- */

type Tok = { t: 'num' | 'str' | 'ref' | 'range' | 'cols' | 'rows' | 'fn' | 'op' | '(' | ')' | ',' | 'bool' | 'err'; v: string };

const RX = {
  rows: /\$?\d{1,7}:\$?\d{1,7}(?![\w.])/y,
  num: /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy,
  range: /\$?[A-Za-z]{1,3}\$?\d{1,7}:\$?[A-Za-z]{1,3}\$?\d{1,7}(?![\w(])/y,
  cols: /\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(])/y,
  ref: /\$?[A-Za-z]{1,3}\$?\d{1,7}(?![\w(])/y,
  word: /[A-Za-z_][A-Za-z0-9_.]*/y,
  err: /#[A-Za-z/0!?]+/y,
};

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  const at = (re: RegExp, i: number) => {
    re.lastIndex = i;
    return re.exec(src)?.[0] ?? null;
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '"') {
      let s = '';
      i++;
      while (i < src.length) {
        if (src[i] === '"' && src[i + 1] === '"') {
          s += '"';
          i += 2;
        } else if (src[i] === '"') break;
        else s += src[i++];
      }
      i++;
      toks.push({ t: 'str', v: s });
      continue;
    }
    let m: string | null;
    if ((m = at(RX.rows, i))) toks.push({ t: 'rows', v: m });
    else if ((m = at(RX.num, i))) toks.push({ t: 'num', v: m });
    else if ((m = at(RX.range, i))) toks.push({ t: 'range', v: m });
    else if ((m = at(RX.cols, i))) toks.push({ t: 'cols', v: m });
    else if ((m = at(RX.ref, i))) toks.push({ t: 'ref', v: m });
    else if ((m = at(RX.word, i))) {
      if (src[i + m.length] === '(') toks.push({ t: 'fn', v: m.toUpperCase() });
      else if (/^(TRUE|FALSE)$/i.test(m)) toks.push({ t: 'bool', v: m.toUpperCase() });
      else toks.push({ t: 'err', v: '#NAME?' });
    } else if (ch === '#' && (m = at(RX.err, i))) toks.push({ t: 'err', v: m.toUpperCase() });
    if (m) {
      i += m.length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') {
      toks.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('+-*/^&=<>%'.includes(ch)) toks.push({ t: 'op', v: ch });
    else if (ch === '(' || ch === ')' || ch === ',') toks.push({ t: ch, v: ch });
    else if (ch === ';') toks.push({ t: ',', v: ',' });
    else throw new FErr('#ERROR!');
    i++;
  }
  return toks;
}

/* ---------- values ---------- */

export type Lookup = (r: number, c: number) => Val | FErr | null;

/** An omitted argument, as in =IF(A1,,5); it reads as an empty cell. */
const EMPTY = new Rng(1, 1, [null]);
const given = (v: V | undefined): v is V => v !== undefined && v !== EMPTY;
const toRng = (v: V): Rng => (v instanceof Rng ? v : new Rng(1, 1, [v]));

/** The single value of an argument; a block of more than one cell is #VALUE!. */
function cellOf(v: V): Cellv {
  if (!(v instanceof Rng)) return v;
  return v.h * v.w === 1 ? (v.cells[0] ?? null) : eVal();
}
const one = (v: V): Val | FErr => cellOf(v) ?? '';

/** A number typed as text ("1,200", "$5", "15%", "12/16/2026"), or null. */
function textNum(s: string): number | null {
  const p = parseInput(s).v;
  return typeof p === 'number' ? p : null;
}

function numc(x: Cellv): number | FErr {
  if (x === null) return 0;
  if (typeof x === 'number' || isErr(x)) return x;
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (x === '') return 0;
  const n = textNum(x);
  return n === null ? eVal() : n;
}
const num = (v: V) => numc(cellOf(v));

function strc(x: Cellv): string | FErr {
  if (x === null) return '';
  if (isErr(x)) return x;
  if (typeof x === 'boolean') return x ? 'TRUE' : 'FALSE';
  return typeof x === 'number' ? display(x) : x;
}
const str = (v: V) => strc(cellOf(v));

function boolc(x: Cellv): boolean | FErr {
  if (x === null) return false;
  if (typeof x === 'boolean' || isErr(x)) return x;
  if (typeof x === 'number') return x !== 0;
  const u = x.toUpperCase();
  return u === 'TRUE' ? true : u === 'FALSE' || u === '' ? false : eVal();
}

/** Excel's sort order: numbers, then text (ignoring case), then FALSE, TRUE. */
const kind = (v: Val) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
function cmp(a: Val, b: Val): number {
  const d = kind(a) - kind(b);
  if (d) return d;
  if (typeof a === 'string') {
    const x = a.toLowerCase();
    const y = (b as string).toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return Number(a) - Number(b) < 0 ? -1 : Number(a) === Number(b) ? 0 : 1;
}
/** An empty cell compares as 0, "" or FALSE, whichever the other side is. */
const blankLike = (o: Cellv): Val => (typeof o === 'string' ? '' : typeof o === 'boolean' ? false : 0);

/** A cell of a block, repeating a single row or column across the other's size; undefined past the edge. */
function pick(m: Rng, r: number, c: number): Cellv | undefined {
  const i = m.h === 1 ? 0 : r;
  const j = m.w === 1 ? 0 : c;
  return i < m.h && j < m.w ? m.at(i, j) : undefined;
}

/** Applies an operator cell by cell when either side is a block, as in =SUMPRODUCT((A1:A9="x")*B1:B9). */
function lift2(a: V, b: V, f: (x: Cellv, y: Cellv) => Val | FErr): V {
  const big = (v: V) => v instanceof Rng && v.h * v.w !== 1;
  if (!big(a) && !big(b)) return f(cellOf(a), cellOf(b));
  const A = toRng(a);
  const B = toRng(b);
  const h = Math.max(A.h, B.h);
  const w = Math.max(A.w, B.w);
  const cells: Cellv[] = new Array(h * w);
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const x = pick(A, r, c);
      const y = pick(B, r, c);
      cells[r * w + c] = x === undefined || y === undefined ? eNA() : f(x, y);
    }
  return new Rng(h, w, cells);
}

function arith(op: string) {
  return (x: Cellv, y: Cellv): Val | FErr => {
    const a = numc(x);
    if (isErr(a)) return a;
    const b = numc(y);
    if (isErr(b)) return b;
    if (op === '/') return b === 0 ? eDiv() : fin(a / b);
    if (op === '^') return a === 0 && b === 0 ? eNum() : fin(a ** b);
    return fin(op === '+' ? a + b : op === '-' ? a - b : a * b);
  };
}
function compareOp(op: string) {
  return (x: Cellv, y: Cellv): Val | FErr => {
    if (isErr(x)) return x;
    if (isErr(y)) return y;
    const c = cmp(x ?? blankLike(y), y ?? blankLike(x));
    return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
  };
}
const OPS: Record<string, (x: Cellv, y: Cellv) => Val | FErr> = {
  '+': arith('+'),
  '-': arith('-'),
  '*': arith('*'),
  '/': arith('/'),
  '^': arith('^'),
  '&': (x, y) => {
    const a = strc(x);
    if (isErr(a)) return a;
    const b = strc(y);
    return isErr(b) ? b : a + b;
  },
};
for (const op of ['=', '<>', '<', '>', '<=', '>=']) OPS[op] = compareOp(op);

/** The numbers a SUM-style function sees: in ranges only real numbers count (text, TRUE and blanks are skipped); typed arguments are converted. */
function nums(args: V[]): number[] | FErr {
  const out: number[] = [];
  for (const a of args) {
    if (a instanceof Rng) {
      for (const x of a.cells) {
        if (typeof x === 'number') out.push(x);
        else if (isErr(x)) return x;
      }
    } else {
      const n = numc(a);
      if (isErr(n)) return n;
      out.push(n);
    }
  }
  return out;
}

/** Number arguments, with defaults for the ones left off the end. */
function nargs(a: V[], defs: number[]): number[] | FErr {
  const out: number[] = [];
  for (let i = 0; i < Math.max(a.length, defs.length); i++) {
    const v = a[i];
    if (v === undefined) {
      out.push(defs[i] ?? 0);
      continue;
    }
    const n = num(v);
    if (isErr(n)) return n;
    out.push(n);
  }
  return out;
}

/** The logical values AND, OR and XOR see: ranges skip text and blanks; typed text must be TRUE or FALSE. */
function bools(a: V[]): boolean[] | FErr {
  const out: boolean[] = [];
  for (const v of a) {
    if (v instanceof Rng) {
      for (const x of v.cells) {
        if (isErr(x)) return x;
        if (typeof x === 'boolean') out.push(x);
        else if (typeof x === 'number') out.push(x !== 0);
      }
    } else {
      const b = boolc(v);
      if (isErr(b)) return b;
      out.push(b);
    }
  }
  return out.length ? out : eVal();
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/* ---------- rounding ---------- */

/** Multiplies by 10^d through the decimal string, so 1.005 stays 1.005 rather than 1.00499. */
const shift = (x: number, d: number) => {
  const [m, e = '0'] = String(x).split('e');
  return Number(`${m}e${Number(e) + d}`);
};
/** Excel works to 15 significant digits. */
const p15 = (x: number) => Number(x.toPrecision(15));
/** Rounds to d places: mode 0 half away from zero, 1 away from zero, -1 toward zero. */
function roundTo(x: number, d: number, mode = 0): number {
  const k = Math.trunc(d);
  const a = shift(p15(Math.abs(x)), k);
  const r = mode === 0 ? Math.round(a) : mode > 0 ? Math.ceil(a) : Math.floor(a);
  const out = (x < 0 ? -1 : 1) * shift(r, -k);
  return out === 0 ? 0 : out;
}

/* ---------- dates: Excel serial numbers, day 1 = 1900-01-01 ---------- */

const DAY_MS = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Serial of a calendar date; months and days may run over, as in DATE(2026,14,1). Keeps Excel's fake 1900-02-29 (serial 60). */
function serialOf(y: number, m: number, d: number): number {
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  const n = Math.round((t.getTime() - EPOCH) / DAY_MS);
  return n < 61 ? n - 1 : n;
}
/** Year, month (1-12) and day of a serial. */
function ymd(s: number): [number, number, number] {
  const n = Math.floor(s);
  if (n === 60) return [1900, 2, 29];
  const t = new Date(EPOCH + (n < 60 ? n + 1 : n) * DAY_MS);
  return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
}
/** Days in a month (1-12). */
function dim(y: number, m: number): number {
  const t = new Date(0);
  t.setUTCFullYear(y, m, 0);
  return t.getUTCDate();
}
/** Day of the week, 0 Sunday to 6 Saturday, matching Excel even before March 1900. */
const dow = (s: number) => (((Math.floor(s) + 6) % 7) + 7) % 7;
/** Whole day and seconds into the day, rounded to the second. */
function splitTime(s: number): [number, number] {
  const tot = Math.round(s * 86400);
  const day = Math.floor(tot / 86400);
  return [day, tot - day * 86400];
}

/** A Date as an Excel serial number in local time; the fraction is the time of day. */
export function toSerial(d: Date): number {
  const secs = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
  return serialOf(d.getFullYear(), d.getMonth() + 1, d.getDate()) + secs / 86400;
}
/** An Excel serial number as a local Date. */
export function fromSerial(n: number): Date {
  const day = Math.floor(n);
  const [y, m, d] = ymd(day);
  return new Date(y, m - 1, d, 0, 0, 0, Math.round((n - day) * DAY_MS));
}

function serialArg(v: V): number | FErr {
  const n = num(v);
  return isErr(n) ? n : n < 0 ? eNum() : n;
}
function isoWeek(s: number): number {
  const d = Math.floor(s);
  const thu = d - ((dow(d) + 6) % 7) + 3;
  return Math.floor((thu - serialOf(ymd(thu)[0], 1, 1)) / 7) + 1;
}
/** Holiday serials from a list of dates. */
function holidays(v: V | undefined): Set<number> | FErr {
  if (!given(v)) return new Set();
  const n = nums([v]);
  return isErr(n) ? n : new Set(n.map(Math.floor));
}
const isWorkday = (d: number, h: Set<number>) => dow(d) !== 0 && dow(d) !== 6 && !h.has(d);
/** Months added to a serial: the new year and month, and that month's length. */
function addMonths(s: number, k: number): [number, number, number, number] {
  const [y, m, d] = ymd(s);
  const t = y * 12 + (m - 1) + Math.trunc(k);
  const Y = Math.floor(t / 12);
  const M = (t % 12) + 1;
  return [Y, M, d, dim(Y, M)];
}

/* ---------- typed entries ---------- */

const NUMISH = /^([+-]?)(\$?)([+-]?)(\d{1,3}(?:,\d{3})+|\d+|(?=\.\d))(\.\d*)?(e[+-]?\d+)?(%?)$/i;
function numberish(t: string): { v: number; f?: NumFmt; d?: number } | null {
  let s = t;
  let neg = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    s = s.slice(1, -1).trim();
    neg = true;
  }
  const m = NUMISH.exec(s);
  if (!m) return null;
  const [, s1, cur, s2, int = '', dec = '', exp = '', pct] = m;
  if ((s1 && s2) || (s2 && !cur) || (neg && (s1 || s2)) || (cur && pct) || (exp && (cur || pct || int.includes(',')))) return null;
  let v = Number(`${int.replace(/,/g, '')}${dec}${exp}${pct ? 'e-2' : ''}`);
  if (!Number.isFinite(v)) return null;
  if (neg || s1 === '-' || s2 === '-') v = -v;
  if (v === 0) v = 0;
  const f: NumFmt | undefined = cur ? 'cur' : pct ? 'pct' : int.includes(',') ? 'num' : undefined;
  return f ? { v, f, d: dec ? dec.length - 1 : 0 } : { v };
}

const TIME_RE = /^(\d{1,2})(?::(\d{2}))?(?::(\d{2}(?:\.\d+)?))?\s*(?:([ap])\.?m?\.?)?$/i;
/** "3:30 PM", "15:30", "3 pm" as a fraction of a day, or null. */
function timeOf(s: string): number | null {
  const m = TIME_RE.exec(s.trim());
  if (!m) return null;
  const [, hs, ms, ss, ap] = m;
  if (ms === undefined && !ap) return null;
  let h = Number(hs);
  const mi = Number(ms ?? 0);
  const se = Number(ss ?? 0);
  if (mi > 59 || se >= 60) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap.toLowerCase() === 'p' ? 12 : 0);
  } else if (h > 23) return null;
  return (h * 3600 + mi * 60 + se) / 86400;
}
function monthOf(s: string): number {
  const x = s.toLowerCase();
  return x.length < 3 ? 0 : MONTHS.findIndex((m) => m.toLowerCase().startsWith(x)) + 1;
}
const fullYear = (y: string) => (y.length <= 2 ? (Number(y) < 30 ? 2000 : 1900) + Number(y) : Number(y));
function dateOf(y: number, m: number, d: number): number | null {
  if (m < 1 || m > 12 || d < 1 || y < 1900 || y > 9999 || d > dim(y, m)) return null;
  return serialOf(y, m, d);
}
const ISO_D = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:(?:T|\s+)(.+))?$/i;
const US_D = /^(\d{1,2})([/-])(\d{1,2})(?:\2(\d{4}|\d{2}))?(?:\s+(.+))?$/;
const MON_D = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?(?:,?\s+(.+))?$/i;
const D_MON = /^(\d{1,2})(?:\s+|-)([A-Za-z]{3,9})\.?(?:(?:,?\s+|-)(\d{4}|\d{2}))?(?:\s+(.+))?$/i;

/** A typed date, time, or both, as a serial with its format; null when it is neither. */
function dateTime(t: string): { v: number; f: NumFmt } | null {
  let m: RegExpExecArray | null;
  let day: number | null;
  let rest: string | undefined;
  const yr = () => new Date().getFullYear();
  if ((m = ISO_D.exec(t))) {
    day = dateOf(Number(m[1]), Number(m[2]), Number(m[3]));
    rest = m[4];
  } else if ((m = US_D.exec(t))) {
    day = m[2] === '-' && !m[4] ? null : dateOf(m[4] ? fullYear(m[4]) : yr(), Number(m[1]), Number(m[3]));
    rest = m[5];
  } else if ((m = MON_D.exec(t))) {
    day = dateOf(m[3] ? Number(m[3]) : yr(), monthOf(m[1]!), Number(m[2]));
    rest = m[4];
  } else if ((m = D_MON.exec(t))) {
    day = dateOf(m[3] ? fullYear(m[3]) : yr(), monthOf(m[2]!), Number(m[1]));
    rest = m[4];
  } else {
    const tm = timeOf(t);
    return tm === null ? null : { v: tm, f: 'time' };
  }
  if (day === null) return null;
  if (!rest) return { v: day, f: 'date' };
  const tm = timeOf(rest);
  return tm === null ? null : { v: day + tm, f: 'dt' };
}

/**
 * What a typed entry means, as Excel's smart entry reads it: "1,200" is 1200 shown with
 * separators, "$1,200.50" currency, "15%" a percent, "12/16/2026" or "Dec 16, 2026" a date,
 * "3:30 PM" a time, TRUE and FALSE logical values. A leading apostrophe keeps the rest as text.
 * `d` is the number of decimals typed, for num, cur and pct.
 */
export function parseInput(raw: string): { v: Val; f?: NumFmt; d?: number } {
  if (raw.startsWith("'")) return { v: raw.slice(1) };
  const t = raw.trim();
  if (t === '') return { v: '' };
  if (/^(true|false)$/i.test(t)) return { v: t.toUpperCase() === 'TRUE' };
  return numberish(t) ?? dateTime(t) ?? { v: raw };
}

/** What a typed value is: a number stays a number ("1,200", "12%" and dates too), anything else is text. */
export function literal(raw: string): Val {
  return parseInput(raw).v;
}

/* ---------- number format codes, for TEXT and the sheet's formats ---------- */

function sections(code: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === '"') q = !q;
    if (ch === '\\' && !q) {
      cur += ch + (code[i + 1] ?? '');
      i++;
    } else if (ch === ';' && !q) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
const unquote = (t: string) => (t[0] === '"' ? t.slice(1, -1) : t[0] === '\\' ? t.slice(1) : t);

const DT_TOK = /"[^"]*"|\\.|yyyy|yy|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|am\/pm|a\/p|[^"\\ymdhsa]+|./gi;
function fmtDate(n: number, code: string): string {
  const toks = code.match(DT_TOK) ?? [];
  const [day, secs] = splitTime(n);
  const [y, mo, d] = ymd(day);
  const h = Math.floor(secs / 3600);
  const mi = Math.floor(secs / 60) % 60;
  const s = secs % 60;
  const ampm = toks.some((t) => /^(am\/pm|a\/p)$/i.test(t));
  const part = (t: string | undefined) => {
    const l = (t ?? '').toLowerCase();
    return /^(h+|s+)$/.test(l) ? l[0]! : /^(m+|d+|y+)$/.test(l) ? 'd' : '';
  };
  const near = (i: number, step: number) => {
    for (let j = i + step; j >= 0 && j < toks.length; j += step) {
      const k = part(toks[j]);
      if (k) return k;
    }
    return '';
  };
  const pad = (x: number) => String(x).padStart(2, '0');
  let out = '';
  toks.forEach((t, i) => {
    const l = t.toLowerCase();
    const month = MONTHS[mo - 1] ?? '';
    switch (l) {
      case 'yyyy':
        out += String(y).padStart(4, '0');
        break;
      case 'yy':
        out += pad(y % 100);
        break;
      case 'mmmmm':
        out += month.slice(0, 1);
        break;
      case 'mmmm':
        out += month;
        break;
      case 'mmm':
        out += month.slice(0, 3);
        break;
      case 'mm':
      case 'm': {
        const x = near(i, -1) === 'h' || near(i, 1) === 's' ? mi : mo;
        out += l === 'mm' ? pad(x) : String(x);
        break;
      }
      case 'dddd':
        out += WEEKDAYS[dow(day)];
        break;
      case 'ddd':
        out += WEEKDAYS[dow(day)]!.slice(0, 3);
        break;
      case 'dd':
        out += pad(d);
        break;
      case 'd':
        out += String(d);
        break;
      case 'hh':
      case 'h': {
        const x = ampm ? h % 12 || 12 : h;
        out += l === 'hh' ? pad(x) : String(x);
        break;
      }
      case 'ss':
        out += pad(s);
        break;
      case 's':
        out += String(s);
        break;
      case 'am/pm':
        out += t[0] === 'a' ? (h < 12 ? 'am' : 'pm') : h < 12 ? 'AM' : 'PM';
        break;
      case 'a/p':
        out += t[0] === 'a' ? (h < 12 ? 'a' : 'p') : h < 12 ? 'A' : 'P';
        break;
      default:
        out += unquote(t);
    }
  });
  return out;
}

function fmtNum(n: number, code: string, signed: boolean): string {
  const toks = code.match(/"[^"]*"|\\.|[0#?.,%]|[^"\\0#?.,%]+/g) ?? [];
  let first = -1;
  let last = -1;
  let pct = 0;
  toks.forEach((t, i) => {
    if (t === '0' || t === '#' || t === '?') {
      if (first < 0) first = i;
      last = i;
    } else if (t === '%') pct++;
  });
  const lit = (ts: string[]) => ts.map(unquote).join('');
  if (first < 0) return lit(toks);
  if (toks[first - 1] === '.') first--;
  let end = last;
  let scale = 0;
  while (toks[end + 1] === ',') {
    end++;
    scale++;
  }
  const pat = toks.slice(first, last + 1);
  const dot = pat.indexOf('.');
  const ip = dot < 0 ? pat : pat.slice(0, dot);
  const dp = dot < 0 ? [] : pat.slice(dot + 1);
  const minInt = ip.filter((t) => t === '0').length;
  const minDec = dp.filter((t) => t === '0').length;
  const maxDec = dp.filter((t) => t === '0' || t === '#' || t === '?').length;
  let x = Math.abs(n);
  if (pct) x = shift(x, 2 * pct);
  if (scale) x = shift(x, -3 * scale);
  x = roundTo(x, maxDec);
  const [is = '', fs = ''] = x.toFixed(maxDec).split('.');
  let f = fs;
  while (f.length > minDec && f.endsWith('0')) f = f.slice(0, -1);
  let i = is === '0' && minInt === 0 ? '' : is;
  i = i.padStart(minInt, '0');
  if (ip.includes(',')) i = i.replace(/\B(?=(\d{3})+$)/g, ',');
  const body = i + (dot >= 0 ? `.${f}` : '');
  return (signed && n < 0 && x !== 0 ? '-' : '') + lit(toks.slice(0, first)) + body + lit(toks.slice(end + 1));
}

/** A value shown with an Excel format code, as TEXT does: "#,##0.00", "0%", "yyyy-mm-dd", "h:mm AM/PM". */
function fmtCode(v: Val, code: string): string {
  const secs = sections(code);
  if (typeof v !== 'number') {
    const s = typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v;
    const sec = secs[3] ?? (secs[0]!.includes('@') ? secs[0]! : null);
    return sec === null ? s : sec.replace(/"([^"]*)"/g, '$1').replace(/@/g, s);
  }
  let sec = secs[0]!;
  let n = v;
  let signed = true;
  if (n < 0 && secs.length > 1) {
    sec = secs[1]!;
    n = -n;
    signed = false;
  } else if (n === 0 && secs.length > 2) sec = secs[2]!;
  sec = sec.replace(/\[[^\]]*\]/g, '');
  if (/^\s*(general|@)?\s*$/i.test(sec)) return display(n);
  const bare = sec.replace(/"[^"]*"|\\./g, '');
  if (/[ymdhs]/i.test(bare) && !/[0#?]/.test(bare)) return n < 0 ? '#VALUE!' : fmtDate(n, sec);
  return fmtNum(n, sec, signed);
}

/** A number with d decimals and thousands separators. */
function fixed(x: number, d: number): string {
  const k = Math.max(0, Math.min(20, Math.trunc(d) || 0));
  const r = roundTo(Math.abs(x), k);
  const s = r.toFixed(k).replace(/^\d+/, (m) => m.replace(/\B(?=(\d{3})+$)/g, ','));
  return x < 0 && r !== 0 ? `-${s}` : s;
}

const DATE_OPTS: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' };

/**
 * Shows a value with a cell format: num (separators, d decimals; whole numbers default to 0,
 * others to 2), cur ($, d default 2), pct (d default 0), date (short local date), time
 * (h:mm AM/PM), dt (both) or text. With no format it shows the value as General, like display().
 */
export function formatValue(v: Val | FErr | null, f?: NumFmt, d?: number): string {
  if (typeof v !== 'number' || !f || f === 'text' || !Number.isFinite(v)) return display(v);
  switch (f) {
    case 'num':
      return fixed(v, d ?? (Number.isInteger(v) ? 0 : 2));
    case 'cur': {
      const s = fixed(v, d ?? 2);
      return s[0] === '-' ? `-$${s.slice(1)}` : `$${s}`;
    }
    case 'pct':
      return `${fixed(shift(v, 2), d ?? 0)}%`;
    case 'time':
      return v < 0 ? display(v) : fmtDate(v, 'h:mm AM/PM');
    case 'date':
    case 'dt': {
      if (v < 0) return display(v);
      const ds = fromSerial(splitTime(v)[0]).toLocaleDateString(undefined, DATE_OPTS);
      return f === 'date' ? ds : `${ds} ${fmtDate(v, 'h:mm AM/PM')}`;
    }
  }
  return display(v);
}

/** Shows a value the way a cell would (Excel's General format). */
export function display(v: Val | FErr | null): string {
  if (v === null) return '';
  if (isErr(v)) return v.code;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '#NUM!';
    const r = Math.round(v * 1e10) / 1e10;
    return Math.abs(r) >= 1e15 ? r.toExponential(6) : String(r);
  }
  return v;
}

/* ---------- criteria and matching ---------- */

function wildSrc(p: string): string {
  let s = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i]!;
    if (ch === '~' && i + 1 < p.length) s += p[++i]!.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    else if (ch === '*') s += '[\\s\\S]*';
    else if (ch === '?') s += '[\\s\\S]';
    else s += ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return s;
}
const wild = (p: string) => new RegExp(`^${wildSrc(p)}$`, 'i');
const hasWild = (p: string) => /[*?~]/.test(p);

/** A test for SUMIF-style criteria: 5, "East", ">100", "<>x", "=a", "a*", "" (blank). */
function criterion(cv: Cellv): (x: Cellv) => boolean {
  if (cv === null) return (x) => x === null || x === '';
  if (isErr(cv)) return (x) => isErr(x) && x.code === cv.code;
  if (typeof cv === 'boolean') return (x) => x === cv;
  const numEq = (n: number) => (x: Cellv) => (typeof x === 'number' ? x === n : typeof x === 'string' && x !== '' && textNum(x) === n);
  if (typeof cv === 'number') return numEq(cv);
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(cv)!;
  const op = m[1] ?? '';
  const rest = m[2] ?? '';
  const blank = (x: Cellv) => x === null || x === '';
  if (rest === '') return op === '<>' ? (x) => !blank(x) : op === '' || op === '=' ? blank : () => false;
  const test = (c: number) => (op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0);
  const n = textNum(rest);
  if (n !== null) {
    if (op === '' || op === '=') return numEq(n);
    if (op === '<>') {
      const eq = numEq(n);
      return (x) => !eq(x);
    }
    return (x) => typeof x === 'number' && test(cmp(x, n));
  }
  const up = rest.toUpperCase();
  if (up === 'TRUE' || up === 'FALSE') {
    const b = up === 'TRUE';
    return op === '<>' ? (x) => x !== b : op === '' || op === '=' ? (x) => x === b : () => false;
  }
  if (op === '' || op === '=' || op === '<>') {
    const re = hasWild(rest) ? wild(rest) : null;
    const low = rest.toLowerCase();
    const eq = (x: Cellv) => typeof x === 'string' && (re ? re.test(x) : x.toLowerCase() === low);
    return op === '<>' ? (x) => !eq(x) : eq;
  }
  return (x) => typeof x === 'string' && test(cmp(x, rest));
}

/** Positions (in reading order) where every criteria range meets its criterion; the ranges must all be h by w. */
function matching(h: number, w: number, pairs: V[]): number[] | FErr {
  if (pairs.length % 2) return eVal();
  let idx: number[] | null = null;
  for (let p = 0; p < pairs.length; p += 2) {
    const R = toRng(pairs[p]!);
    if (R.h !== h || R.w !== w) return eVal();
    const cv = cellOf(pairs[p + 1]!);
    if (isErr(cv) && pairs[p + 1] instanceof Rng) return cv;
    const ok = criterion(cv);
    const next: number[] = [];
    if (idx === null) {
      for (let i = 0; i < h * w; i++) if (ok(R.cells[i] ?? null)) next.push(i);
    } else for (const i of idx) if (ok(R.cells[i] ?? null)) next.push(i);
    idx = next;
  }
  return idx ?? [];
}
/** The numbers at the given positions of a block; an error there is returned. */
function numsAt(T: Rng, idx: number[], w: number): number[] | FErr {
  const out: number[] = [];
  for (const i of idx) {
    const x = T.w === w ? T.cells[i] : T.at(Math.floor(i / w), i % w);
    if (typeof x === 'number') out.push(x);
    else if (isErr(x)) return x;
  }
  return out;
}

/** Where x sits in a list: mode 0 exact (wildcards for text), 1 the largest value not above x in an ascending list, -1 the smallest not below x in a descending one. -1 when absent. */
function findIn(at: (i: number) => Cellv, n: number, x: Val, mode: number): number {
  if (mode === 0) {
    const re = typeof x === 'string' && hasWild(x) ? wild(x) : null;
    for (let i = 0; i < n; i++) {
      const v = at(i);
      if (v === null || isErr(v)) continue;
      if (re ? typeof v === 'string' && re.test(v) : kind(v) === kind(x) && cmp(v, x) === 0) return i;
    }
    return -1;
  }
  let best = -1;
  for (let i = 0; i < n; i++) {
    const v = at(i);
    if (v === null || isErr(v) || kind(v) !== kind(x)) continue;
    const c = cmp(v, x);
    if (mode > 0 ? c <= 0 : c >= 0) best = i;
    else break;
  }
  return best;
}

/** XLOOKUP's search: match 0 exact, -1 exact or next smaller, 1 exact or next larger, 2 wildcard; search 1 first to last, -1 last to first. */
function xfind(at: (i: number) => Cellv, n: number, x: Val, mm: number, sm: number): number {
  const re = mm === 2 && typeof x === 'string' ? wild(x) : null;
  let best = -1;
  let bv: Val | null = null;
  for (let k = 0; k < n; k++) {
    const i = sm < 0 ? n - 1 - k : k;
    const v = at(i);
    if (v === null || isErr(v)) continue;
    if (re) {
      if (typeof v === 'string' && re.test(v)) return i;
      continue;
    }
    if (kind(v) !== kind(x)) continue;
    const c = cmp(v, x);
    if (c === 0) return i;
    if (mm === -1 && c < 0 && (bv === null || cmp(v, bv) > 0)) [best, bv] = [i, v];
    if (mm === 1 && c > 0 && (bv === null || cmp(v, bv) < 0)) [best, bv] = [i, v];
  }
  return best;
}

/* ---------- functions ---------- */

/** What a formula can see: the sheet, its size, its own cell, and blocks already read in this pass. */
type Ctx = { get: Lookup; rows: number; cols: number; r: number; c: number; memo?: Map<string, Rng> };
type Fn = (a: V[], cx: Ctx) => V;
type Cat = 'Math' | 'Logic' | 'Lookup' | 'Text' | 'Date' | 'Finance' | 'Stats';
export type FnInfo = { name: string; args: string; desc: string; cat: Cat };

const FNS: Record<string, { fn: Fn; min: number; max: number }> = {};
const INFO: FnInfo[] = [];

/** Registers a function under one or more names. Its argument count comes from the signature: [optional] and ... (any number more). */
function def(names: string, cat: Cat, args: string, desc: string, fn: Fn) {
  const parts = args ? args.split(/,\s*/) : [];
  const min = parts.filter((p) => p !== '...' && !p.startsWith('[')).length;
  const max = parts.includes('...') ? Infinity : parts.length;
  for (const name of names.split(' ')) {
    FNS[name] = { fn, min, max };
    INFO.push({ name, args, desc, cat });
  }
}
const n1 =
  (f: (x: number) => number | FErr): Fn =>
  (a) => {
    const x = num(a[0]!);
    return isErr(x) ? x : f(x);
  };
const s1 =
  (f: (s: string) => V): Fn =>
  (a) => {
    const s = str(a[0]!);
    return isErr(s) ? s : f(s);
  };
const agg =
  (f: (n: number[]) => number | FErr): Fn =>
  (a) => {
    const n = nums(a);
    return isErr(n) ? n : f(n);
  };
function variance(n: number[], sample: boolean): number | FErr {
  if (n.length < (sample ? 2 : 1)) return eDiv();
  const m = sum(n) / n.length;
  let s = 0;
  for (const x of n) s += (x - m) ** 2;
  return s / (n.length - (sample ? 1 : 0));
}
const sqrtOf = (v: number | FErr) => (isErr(v) ? v : Math.sqrt(v));
function kth(a: V[], large: boolean): V {
  const n = nums([a[0]!]);
  if (isErr(n)) return n;
  const k = num(a[1]!);
  if (isErr(k)) return k;
  const i = Math.ceil(k);
  if (i < 1 || i > n.length) return eNum();
  n.sort((x, y) => (large ? y - x : x - y));
  return n[i - 1]!;
}
const isText = (x: Cellv) => typeof x === 'string';
/** SUMIF's sum range, grown from its top-left cell to the criteria range's size, as Excel does with =SUMIF(A1:A9,"x",B1). */
function sized(v: V | undefined, R: Rng, cx: Ctx): Rng {
  if (!given(v)) return R;
  const T = toRng(v);
  if ((T.h === R.h && T.w === R.w) || T.r0 < 0) return T;
  const cells: Cellv[] = new Array(R.h * R.w);
  for (let r = 0; r < R.h; r++) for (let c = 0; c < R.w; c++) cells[r * R.w + c] = cx.get(T.r0 + r, T.c0 + c);
  return new Rng(R.h, R.w, cells, T.r0, T.c0);
}

/* Maths */
def('ABS', 'Math', 'number', 'The number without its sign.', n1(Math.abs));
def('CEILING', 'Math', 'number, [significance]', 'Rounds a number up to the nearest multiple of significance.', (a) => {
  const p = nargs(a, [0, 1]);
  if (isErr(p)) return p;
  const [x, sig] = p as [number, number];
  if (sig === 0) return 0;
  if (x > 0 && sig < 0) return eNum();
  return p15(Math.ceil(p15(x / sig)) * sig);
});
def('EXP', 'Math', 'number', 'e raised to the power of a number.', n1((x) => fin(Math.exp(x))));
def('FLOOR', 'Math', 'number, [significance]', 'Rounds a number down to the nearest multiple of significance.', (a) => {
  const p = nargs(a, [0, 1]);
  if (isErr(p)) return p;
  const [x, sig] = p as [number, number];
  if (sig === 0) return x === 0 ? 0 : eDiv();
  if (x > 0 && sig < 0) return eNum();
  return p15(Math.floor(p15(x / sig)) * sig);
});
def('INT', 'Math', 'number', 'Rounds a number down to a whole number.', n1(Math.floor));
def('LN', 'Math', 'number', 'The natural logarithm of a number.', n1((x) => (x <= 0 ? eNum() : Math.log(x))));
def('LOG', 'Math', 'number, [base]', 'The logarithm of a number to a base (10 if left out).', (a) => {
  const p = nargs(a, [0, 10]);
  if (isErr(p)) return p;
  const [x, b] = p as [number, number];
  if (x <= 0 || b <= 0) return eNum();
  return b === 1 ? eDiv() : Math.log(x) / Math.log(b);
});
def('LOG10', 'Math', 'number', 'The base-10 logarithm of a number.', n1((x) => (x <= 0 ? eNum() : Math.log10(x))));
def('MOD', 'Math', 'number, divisor', 'The remainder after division; it takes the sign of the divisor.', (a) => {
  const p = nargs(a, []);
  if (isErr(p)) return p;
  const [n, d] = p as [number, number];
  return d === 0 ? eDiv() : p15(n - d * Math.floor(n / d));
});
def('PI', 'Math', '', 'The number pi, 3.14159265358979.', () => Math.PI);
def('POWER', 'Math', 'number, power', 'A number raised to a power.', (a) => OPS['^']!(cellOf(a[0]!), cellOf(a[1]!)));
def('PRODUCT', 'Math', 'number1, [number2], ...', 'Multiplies numbers together.', agg((n) => (n.length ? n.reduce((s, x) => s * x, 1) : 0)));
def('RAND', 'Math', '', 'A random number from 0 up to 1; changes on every edit.', () => Math.random());
def('RANDBETWEEN', 'Math', 'bottom, top', 'A random whole number between two numbers.', (a) => {
  const p = nargs(a, []);
  if (isErr(p)) return p;
  const lo = Math.ceil(p[0]!);
  const hi = Math.floor(p[1]!);
  return lo > hi ? eNum() : lo + Math.floor(Math.random() * (hi - lo + 1));
});
const rounder =
  (mode: number): Fn =>
  (a) => {
    const p = nargs(a, [0, 0]);
    return isErr(p) ? p : roundTo(p[0]!, p[1]!, mode);
  };
def('ROUND', 'Math', 'number, [num_digits]', 'Rounds a number to a number of digits, halves away from zero.', rounder(0));
def('ROUNDDOWN', 'Math', 'number, [num_digits]', 'Rounds a number toward zero.', rounder(-1));
def('ROUNDUP', 'Math', 'number, [num_digits]', 'Rounds a number away from zero.', rounder(1));
def('SIGN', 'Math', 'number', '1 for a positive number, -1 for a negative one, 0 for zero.', n1(Math.sign));
def('SQRT', 'Math', 'number', 'The square root of a number.', n1((x) => (x < 0 ? eNum() : Math.sqrt(x))));
def('SUM', 'Math', 'number1, [number2], ...', 'Adds up numbers and ranges.', agg(sum));
def('SUMIF', 'Math', 'range, criteria, [sum_range]', 'Adds the cells that meet a condition, such as ">100" or "East".', (a, cx) => {
  const R = toRng(a[0]!);
  const idx = matching(R.h, R.w, [R, a[1]!]);
  if (isErr(idx)) return idx;
  const n = numsAt(sized(a[2], R, cx), idx, R.w);
  return isErr(n) ? n : sum(n);
});
def('SUMIFS', 'Math', 'sum_range, criteria_range1, criteria1, ...', 'Adds the cells that meet every condition.', (a) => {
  const T = toRng(a[0]!);
  const idx = matching(T.h, T.w, a.slice(1));
  if (isErr(idx)) return idx;
  const n = numsAt(T, idx, T.w);
  return isErr(n) ? n : sum(n);
});
def('SUMPRODUCT', 'Math', 'array1, [array2], ...', 'Multiplies matching cells of ranges and adds up the results.', (a) => {
  const R = a.map(toRng);
  const { h, w } = R[0]!;
  if (R.some((m) => m.h !== h || m.w !== w)) return eVal();
  let s = 0;
  for (let i = 0; i < h * w; i++) {
    let p = 1;
    for (const m of R) {
      const x = m.cells[i] ?? null;
      if (isErr(x)) return x;
      p *= typeof x === 'number' ? x : 0;
    }
    s += p;
  }
  return s;
});
def('SUMSQ', 'Math', 'number1, [number2], ...', 'Adds up the squares of numbers.', agg((n) => sum(n.map((x) => x * x))));
def('TRUNC', 'Math', 'number, [num_digits]', 'Cuts a number to a number of digits, dropping the rest.', rounder(-1));

/* Statistics */
def('AVERAGE AVG', 'Stats', 'number1, [number2], ...', 'The mean of the numbers.', agg((n) => (n.length ? sum(n) / n.length : eDiv())));
def('AVERAGEIF', 'Stats', 'range, criteria, [average_range]', 'The mean of the cells that meet a condition.', (a, cx) => {
  const R = toRng(a[0]!);
  const idx = matching(R.h, R.w, [R, a[1]!]);
  if (isErr(idx)) return idx;
  const n = numsAt(sized(a[2], R, cx), idx, R.w);
  return isErr(n) ? n : n.length ? sum(n) / n.length : eDiv();
});
def('AVERAGEIFS', 'Stats', 'average_range, criteria_range1, criteria1, ...', 'The mean of the cells that meet every condition.', (a) => {
  const T = toRng(a[0]!);
  const idx = matching(T.h, T.w, a.slice(1));
  if (isErr(idx)) return idx;
  const n = numsAt(T, idx, T.w);
  return isErr(n) ? n : n.length ? sum(n) / n.length : eDiv();
});
def('COUNT', 'Stats', 'value1, [value2], ...', 'Counts the cells that hold numbers.', (a) => {
  let k = 0;
  for (const v of a) {
    if (v instanceof Rng) {
      for (const x of v.cells) if (typeof x === 'number') k++;
    } else if (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && textNum(v) !== null)) k++;
  }
  return k;
});
def('COUNTA', 'Stats', 'value1, [value2], ...', 'Counts the cells that are not empty.', (a) => {
  let k = 0;
  for (const v of a) {
    if (v instanceof Rng) {
      for (const x of v.cells) if (x !== null) k++;
    } else k++;
  }
  return k;
});
def('COUNTBLANK', 'Stats', 'range', 'Counts the empty cells in a range.', (a) => toRng(a[0]!).cells.filter((x) => x === null || x === '').length);
def('COUNTIF', 'Stats', 'range, criteria', 'Counts the cells that meet a condition.', (a) => {
  const R = toRng(a[0]!);
  const idx = matching(R.h, R.w, [R, a[1]!]);
  return isErr(idx) ? idx : idx.length;
});
def('COUNTIFS', 'Stats', 'criteria_range1, criteria1, ...', 'Counts the cells that meet every condition.', (a) => {
  const R = toRng(a[0]!);
  const idx = matching(R.h, R.w, a);
  return isErr(idx) ? idx : idx.length;
});
def('LARGE', 'Stats', 'array, k', 'The k-th largest number.', (a) => kth(a, true));
def('MAX', 'Stats', 'number1, [number2], ...', 'The largest number.', agg((n) => (n.length ? Math.max(...n) : 0)));
def('MAXIFS', 'Stats', 'max_range, criteria_range1, criteria1, ...', 'The largest of the cells that meet every condition.', (a) => {
  const T = toRng(a[0]!);
  const idx = matching(T.h, T.w, a.slice(1));
  if (isErr(idx)) return idx;
  const n = numsAt(T, idx, T.w);
  return isErr(n) ? n : n.length ? Math.max(...n) : 0;
});
def('MEDIAN', 'Stats', 'number1, [number2], ...', 'The middle number.', (a) => {
  const n = nums(a);
  if (isErr(n)) return n;
  if (!n.length) return eNum();
  n.sort((x, y) => x - y);
  const m = Math.floor(n.length / 2);
  return n.length % 2 ? n[m]! : (n[m - 1]! + n[m]!) / 2;
});
def('MIN', 'Stats', 'number1, [number2], ...', 'The smallest number.', agg((n) => (n.length ? Math.min(...n) : 0)));
def('MINIFS', 'Stats', 'min_range, criteria_range1, criteria1, ...', 'The smallest of the cells that meet every condition.', (a) => {
  const T = toRng(a[0]!);
  const idx = matching(T.h, T.w, a.slice(1));
  if (isErr(idx)) return idx;
  const n = numsAt(T, idx, T.w);
  return isErr(n) ? n : n.length ? Math.min(...n) : 0;
});
def(
  'MODE MODE.SNGL',
  'Stats',
  'number1, [number2], ...',
  'The most common number.',
  agg((n) => {
    const seen = new Map<number, number>();
    for (const x of n) seen.set(x, (seen.get(x) ?? 0) + 1);
    let best = 1;
    let bv: number | FErr = eNA();
    // Ties go to the number that appears first, as in Excel.
    for (const [x, k] of seen) if (k > best) [best, bv] = [k, x];
    return bv;
  }),
);
def('RANK RANK.EQ', 'Stats', 'number, ref, [order]', 'The rank of a number in a list: 1 is the largest (or the smallest when order is 1).', (a) => {
  const x = num(a[0]!);
  if (isErr(x)) return x;
  const n = nums([a[1]!]);
  if (isErr(n)) return n;
  const o = given(a[2]) ? num(a[2]) : 0;
  if (isErr(o)) return o;
  if (!n.includes(x)) return eNA();
  return 1 + n.filter((v) => (o ? v < x : v > x)).length;
});
def('SMALL', 'Stats', 'array, k', 'The k-th smallest number.', (a) => kth(a, false));
def('STDEV STDEV.S', 'Stats', 'number1, [number2], ...', 'Standard deviation of a sample.', agg((n) => sqrtOf(variance(n, true))));
def('STDEV.P', 'Stats', 'number1, [number2], ...', 'Standard deviation of a whole population.', agg((n) => sqrtOf(variance(n, false))));
def('VAR VAR.S', 'Stats', 'number1, [number2], ...', 'Variance of a sample.', agg((n) => variance(n, true)));
def('VAR.P', 'Stats', 'number1, [number2], ...', 'Variance of a whole population.', agg((n) => variance(n, false)));

/* Logic and information */
def('AND', 'Logic', 'logical1, [logical2], ...', 'TRUE when every condition is true.', (a) => {
  const b = bools(a);
  return isErr(b) ? b : b.every(Boolean);
});
def('FALSE', 'Logic', '', 'The logical value FALSE.', () => false);
def('IF', 'Logic', 'logical_test, [value_if_true], [value_if_false]', 'One value when a condition is true, another when it is false.', (a) => {
  const t = a[0]!;
  const yes = a[1] ?? true;
  const no = a[2] ?? false;
  if (t instanceof Rng && t.h * t.w > 1) {
    const Y = toRng(yes);
    const N = toRng(no);
    const cells = t.cells.map((x, i) => {
      const b = boolc(x);
      if (isErr(b)) return b;
      const p = pick(b ? Y : N, Math.floor(i / t.w), i % t.w);
      return p === undefined ? eNA() : p;
    });
    return new Rng(t.h, t.w, cells);
  }
  const b = boolc(cellOf(t));
  return isErr(b) ? b : b ? yes : no;
});
def('IFERROR', 'Logic', 'value, value_if_error', 'The value, or something else when it is an error.', (a) => (isErr(cellOf(a[0]!)) && !(a[0] instanceof Rng && a[0].h * a[0].w > 1) ? a[1]! : a[0]!));
def('IFNA', 'Logic', 'value, value_if_na', 'The value, or something else when it is #N/A.', (a) => {
  const x = cellOf(a[0]!);
  return isErr(x) && x.code === '#N/A' ? a[1]! : a[0]!;
});
def('IFS', 'Logic', 'logical_test1, value_if_true1, ...', 'The value for the first condition that is true.', (a) => {
  if (a.length % 2) return eVal();
  for (let i = 0; i < a.length; i += 2) {
    const b = boolc(cellOf(a[i]!));
    if (isErr(b)) return b;
    if (b) return a[i + 1]!;
  }
  return eNA();
});
def('ISBLANK', 'Logic', 'value', 'TRUE when the cell is empty.', (a) => cellOf(a[0]!) === null);
def('ISERR', 'Logic', 'value', 'TRUE for any error except #N/A.', (a) => {
  const x = cellOf(a[0]!);
  return isErr(x) && x.code !== '#N/A';
});
def('ISERROR', 'Logic', 'value', 'TRUE for any error.', (a) => isErr(cellOf(a[0]!)));
const parity =
  (odd: boolean): Fn =>
  (a) => {
    const x = num(a[0]!);
    return isErr(x) ? x : (Math.abs(Math.trunc(x)) % 2 === 1) === odd;
  };
def('ISEVEN', 'Logic', 'number', 'TRUE when the number is even.', parity(false));
def('ISLOGICAL', 'Logic', 'value', 'TRUE for TRUE or FALSE.', (a) => typeof cellOf(a[0]!) === 'boolean');
def('ISNA', 'Logic', 'value', 'TRUE for #N/A.', (a) => {
  const x = cellOf(a[0]!);
  return isErr(x) && x.code === '#N/A';
});
def('ISNUMBER', 'Logic', 'value', 'TRUE when the value is a number.', (a) => typeof cellOf(a[0]!) === 'number');
def('ISODD', 'Logic', 'number', 'TRUE when the number is odd.', parity(true));
def('ISTEXT', 'Logic', 'value', 'TRUE when the value is text.', (a) => isText(cellOf(a[0]!)));
def('NA', 'Logic', '', 'The #N/A error, for "no value available".', () => eNA());
def('NOT', 'Logic', 'logical', 'Turns TRUE into FALSE and FALSE into TRUE.', (a) => {
  const b = boolc(cellOf(a[0]!));
  return isErr(b) ? b : !b;
});
def('OR', 'Logic', 'logical1, [logical2], ...', 'TRUE when any condition is true.', (a) => {
  const b = bools(a);
  return isErr(b) ? b : b.some(Boolean);
});
def('SWITCH', 'Logic', 'expression, value1, result1, ...', 'Compares a value with a list and returns the matching result, or a last default.', (a) => {
  const x = one(a[0]!);
  if (isErr(x)) return x;
  let i = 1;
  for (; i + 1 < a.length; i += 2) {
    const v = one(a[i]!);
    if (isErr(v)) return v;
    if (kind(v) === kind(x) && cmp(v, x) === 0) return a[i + 1]!;
  }
  return i < a.length ? a[i]! : eNA();
});
def('TRUE', 'Logic', '', 'The logical value TRUE.', () => true);
def('XOR', 'Logic', 'logical1, [logical2], ...', 'TRUE when an odd number of conditions are true.', (a) => {
  const b = bools(a);
  return isErr(b) ? b : b.filter(Boolean).length % 2 === 1;
});

/* Lookup */
def('CHOOSE', 'Lookup', 'index_num, value1, ...', 'Picks a value from a list by its position.', (a) => {
  const k = num(a[0]!);
  if (isErr(k)) return k;
  const i = Math.trunc(k);
  return i < 1 || i >= a.length ? eVal() : a[i]!;
});
def('COLUMN', 'Lookup', '[reference]', 'The column number of a reference, or of this cell.', (a, cx) => {
  const v = a[0];
  if (v === undefined) return cx.c >= 0 ? cx.c + 1 : eVal();
  return v instanceof Rng && v.c0 >= 0 ? v.c0 + 1 : eVal();
});
def('COLUMNS', 'Lookup', 'array', 'The number of columns in a range.', (a) => toRng(a[0]!).w);
const lookup =
  (vertical: boolean): Fn =>
  (a) => {
    const x = one(a[0]!);
    if (isErr(x)) return x;
    const T = toRng(a[1]!);
    const k = num(a[2]!);
    if (isErr(k)) return k;
    const col = Math.trunc(k);
    if (col < 1) return eVal();
    if (col > (vertical ? T.w : T.h)) return eRef();
    const approx = a[3] === undefined ? true : boolc(cellOf(a[3]));
    if (isErr(approx)) return approx;
    const i = vertical ? findIn((r) => T.at(r, 0), T.h, x, approx ? 1 : 0) : findIn((c) => T.at(0, c), T.w, x, approx ? 1 : 0);
    if (i < 0) return eNA();
    return (vertical ? T.at(i, col - 1) : T.at(col - 1, i)) ?? 0;
  };
def('HLOOKUP', 'Lookup', 'lookup_value, table_array, row_index_num, [range_lookup]', 'Finds a value in the top row of a table and returns one from a row below.', lookup(false));
def('INDEX', 'Lookup', 'array, row_num, [column_num]', 'The cell at a row and column of a range.', (a) => {
  const m = toRng(a[0]!);
  const p = nargs(a.slice(1), [0, 0]);
  if (isErr(p)) return p;
  let r = Math.trunc(p[0]!);
  let c = Math.trunc(p[1]!);
  if (a.length === 2 && m.h === 1) [r, c] = [1, r];
  else if (a.length === 2 && m.w === 1) c = 1;
  if (r < 0 || c < 0) return eVal();
  if (r > m.h || c > m.w) return eRef();
  return m.sub(r ? r - 1 : 0, c ? c - 1 : 0, r ? 1 : m.h, c ? 1 : m.w);
});
def('MATCH', 'Lookup', 'lookup_value, lookup_array, [match_type]', 'The position of a value in a list: 0 exact, 1 largest not above (sorted up), -1 smallest not below (sorted down).', (a) => {
  const x = one(a[0]!);
  if (isErr(x)) return x;
  const m = toRng(a[1]!);
  if (m.h !== 1 && m.w !== 1) return eNA();
  const t = a[2] === undefined ? 1 : num(a[2]);
  if (isErr(t)) return t;
  const i = findIn((k) => m.cells[k] ?? null, m.cells.length, x, Math.sign(t));
  return i < 0 ? eNA() : i + 1;
});
def('ROW', 'Lookup', '[reference]', 'The row number of a reference, or of this cell.', (a, cx) => {
  const v = a[0];
  if (v === undefined) return cx.r >= 0 ? cx.r + 1 : eVal();
  return v instanceof Rng && v.r0 >= 0 ? v.r0 + 1 : eVal();
});
def('ROWS', 'Lookup', 'array', 'The number of rows in a range.', (a) => toRng(a[0]!).h);
def('VLOOKUP', 'Lookup', 'lookup_value, table_array, col_index_num, [range_lookup]', 'Finds a value in the first column of a table and returns one from a column to its right.', lookup(true));
def(
  'XLOOKUP',
  'Lookup',
  'lookup_value, lookup_array, return_array, [if_not_found], [match_mode], [search_mode]',
  'Finds a value in one range and returns the matching item from another.',
  (a) => {
    const x = one(a[0]!);
    if (isErr(x)) return x;
    const L = toRng(a[1]!);
    const R = toRng(a[2]!);
    const vert = L.w === 1;
    if (!vert && L.h !== 1) return eVal();
    const n = vert ? L.h : L.w;
    if ((vert ? R.h : R.w) !== n) return eVal();
    const p = nargs(a.slice(4), [0, 1]);
    if (isErr(p)) return p;
    const i = xfind((k) => L.cells[k] ?? null, n, x, Math.trunc(p[0]!), Math.sign(p[1]!) || 1);
    if (i < 0) return given(a[3]) ? a[3] : eNA();
    return vert ? R.sub(i, 0, 1, R.w) : R.sub(0, i, R.h, 1);
  },
);

/* Text */
def('CHAR', 'Text', 'number', 'The character with a code from 1 to 255.', (a) => {
  const x = num(a[0]!);
  if (isErr(x)) return x;
  const k = Math.trunc(x);
  return k < 1 || k > 255 ? eVal() : String.fromCharCode(k);
});
def('CLEAN', 'Text', 'text', 'Removes characters that cannot be printed.', s1((s) => s.replace(/[\x00-\x1f]/g, '')));
def('CODE', 'Text', 'text', 'The code of the first character.', s1((s) => (s ? s.charCodeAt(0) : eVal())));
def('CONCAT CONCATENATE', 'Text', 'text1, [text2], ...', 'Joins text together.', (a) => {
  let s = '';
  for (const v of a)
    for (const x of v instanceof Rng ? v.cells : [v]) {
      const t = strc(x);
      if (isErr(t)) return t;
      s += t;
    }
  return s;
});
def('EXACT', 'Text', 'text1, text2', 'TRUE when two texts are the same, including case.', (a) => {
  const x = str(a[0]!);
  if (isErr(x)) return x;
  const y = str(a[1]!);
  return isErr(y) ? y : x === y;
});
const findText =
  (ci: boolean): Fn =>
  (a) => {
    const f = str(a[0]!);
    if (isErr(f)) return f;
    const s = str(a[1]!);
    if (isErr(s)) return s;
    const st = a[2] === undefined ? 1 : num(a[2]);
    if (isErr(st)) return st;
    const k = Math.trunc(st);
    if (k < 1 || k > s.length + 1) return eVal();
    let i: number;
    if (!ci) i = s.indexOf(f, k - 1);
    else if (hasWild(f)) {
      const at = s.slice(k - 1).search(new RegExp(wildSrc(f), 'i'));
      i = at < 0 ? -1 : at + k - 1;
    } else i = s.toLowerCase().indexOf(f.toLowerCase(), k - 1);
    return i < 0 ? eVal() : i + 1;
  };
def('FIND', 'Text', 'find_text, within_text, [start_num]', 'Where one text starts inside another (matching case).', findText(false));
const cut = (f: (s: string, n: number) => string): Fn =>
  (a) => {
    const s = str(a[0]!);
    if (isErr(s)) return s;
    const n = a[1] === undefined ? 1 : num(a[1]);
    if (isErr(n)) return n;
    return n < 0 ? eVal() : f(s, Math.trunc(n));
  };
def('LEFT', 'Text', 'text, [num_chars]', 'The first characters of a text.', cut((s, n) => s.slice(0, n)));
def('LEN', 'Text', 'text', 'The number of characters in a text.', s1((s) => s.length));
def('LOWER', 'Text', 'text', 'Text in lower case.', s1((s) => s.toLowerCase()));
def('MID', 'Text', 'text, start_num, num_chars', 'Characters from the middle of a text.', (a) => {
  const s = str(a[0]!);
  if (isErr(s)) return s;
  const p = nargs(a.slice(1), []);
  if (isErr(p)) return p;
  const st = Math.trunc(p[0]!);
  const n = Math.trunc(p[1]!);
  return st < 1 || n < 0 ? eVal() : s.slice(st - 1, st - 1 + n);
});
def('PROPER', 'Text', 'text', 'Text with the first letter of each word in capitals.', s1((s) => {
  let out = '';
  let prev = false;
  for (const ch of s.toLowerCase()) {
    const letter = ch.toLowerCase() !== ch.toUpperCase();
    out += letter && !prev ? ch.toUpperCase() : ch;
    prev = letter;
  }
  return out;
}));
def('REPLACE', 'Text', 'old_text, start_num, num_chars, new_text', 'Replaces characters at a position with new text.', (a) => {
  const s = str(a[0]!);
  if (isErr(s)) return s;
  const p = nargs([a[1]!, a[2]!], []);
  if (isErr(p)) return p;
  const t = str(a[3]!);
  if (isErr(t)) return t;
  const st = Math.trunc(p[0]!);
  const n = Math.trunc(p[1]!);
  return st < 1 || n < 0 ? eVal() : s.slice(0, st - 1) + t + s.slice(st - 1 + n);
});
def('REPT', 'Text', 'text, number_times', 'Repeats a text a number of times.', (a) => {
  const s = str(a[0]!);
  if (isErr(s)) return s;
  const n = num(a[1]!);
  if (isErr(n)) return n;
  const k = Math.trunc(n);
  return k < 0 || s.length * k > 32767 ? eVal() : s.repeat(k);
});
def('RIGHT', 'Text', 'text, [num_chars]', 'The last characters of a text.', cut((s, n) => (n ? s.slice(-n) : '')));
def('SEARCH', 'Text', 'find_text, within_text, [start_num]', 'Where one text starts inside another, ignoring case; * and ? are wildcards.', findText(true));
def('SUBSTITUTE', 'Text', 'text, old_text, new_text, [instance_num]', 'Replaces old text with new text, every time or only the n-th time.', (a) => {
  const s = str(a[0]!);
  if (isErr(s)) return s;
  const o = str(a[1]!);
  if (isErr(o)) return o;
  const t = str(a[2]!);
  if (isErr(t)) return t;
  if (!o) return s;
  if (a[3] === undefined) return s.split(o).join(t);
  const k = num(a[3]);
  if (isErr(k)) return k;
  if (Math.trunc(k) < 1) return eVal();
  let i = -1;
  for (let n = 0; n < Math.trunc(k); n++) {
    i = s.indexOf(o, i + 1);
    if (i < 0) return s;
  }
  return s.slice(0, i) + t + s.slice(i + o.length);
});
def('TEXT', 'Text', 'value, format_text', 'A number as text in a format such as "#,##0.00", "0%" or "mmm d, yyyy".', (a) => {
  const c = cellOf(a[0]!);
  if (isErr(c)) return c;
  const code = str(a[1]!);
  if (isErr(code)) return code;
  const x = c === null ? 0 : c;
  const n = typeof x === 'string' ? textNum(x) : null;
  return fmtCode(n ?? x, code);
});
def('TEXTJOIN', 'Text', 'delimiter, ignore_empty, text1, ...', 'Joins text with a delimiter between, optionally skipping empty cells.', (a) => {
  const d = str(a[0]!);
  if (isErr(d)) return d;
  const skip = boolc(cellOf(a[1]!));
  if (isErr(skip)) return skip;
  const parts: string[] = [];
  for (const v of a.slice(2))
    for (const x of v instanceof Rng ? v.cells : [v]) {
      const t = strc(x);
      if (isErr(t)) return t;
      if (!skip || t !== '') parts.push(t);
    }
  return parts.join(d);
});
def('TRIM', 'Text', 'text', 'Removes extra spaces, leaving single spaces between words.', s1((s) => s.trim().replace(/\s+/g, ' ')));
def('UPPER', 'Text', 'text', 'Text in capitals.', s1((s) => s.toUpperCase()));
def('VALUE', 'Text', 'text', 'Turns text that looks like a number, date or time into a number.', (a) => {
  const x = cellOf(a[0]!);
  if (x === null) return 0;
  if (typeof x === 'number' || isErr(x)) return x;
  if (typeof x === 'boolean') return eVal();
  return textNum(x) ?? eVal();
});

/* Dates and times */
const datePart = (f: (y: number, m: number, d: number) => number): Fn =>
  (a) => {
    const s = serialArg(a[0]!);
    return isErr(s) ? s : f(...ymd(s));
  };
const timePart = (f: (secs: number) => number): Fn =>
  (a) => {
    const s = serialArg(a[0]!);
    return isErr(s) ? s : f(splitTime(s)[1]);
  };
def('DATE', 'Date', 'year, month, day', 'The date for a year, month and day.', (a) => {
  const p = nargs(a, []);
  if (isErr(p)) return p;
  let y = Math.trunc(p[0]!);
  if (y < 0 || y > 9999) return eNum();
  if (y < 1900) y += 1900;
  const s = serialOf(y, Math.trunc(p[1]!), Math.trunc(p[2]!));
  return s < 0 ? eNum() : s;
});
def('DATEDIF', 'Date', 'start_date, end_date, unit', 'Whole years ("Y"), months ("M") or days ("D") between two dates; also "YM", "MD", "YD".', (a) => {
  const s = serialArg(a[0]!);
  if (isErr(s)) return s;
  const e = serialArg(a[1]!);
  if (isErr(e)) return e;
  const u = str(a[2]!);
  if (isErr(u)) return u;
  const d0 = Math.floor(s);
  const d1 = Math.floor(e);
  if (d0 > d1) return eNum();
  const [y0, m0, dd0] = ymd(d0);
  const [y1, m1, dd1] = ymd(d1);
  const months = (y1 - y0) * 12 + m1 - m0 - (dd1 < dd0 ? 1 : 0);
  switch (u.toUpperCase()) {
    case 'D':
      return d1 - d0;
    case 'M':
      return months;
    case 'Y':
      return Math.floor(months / 12);
    case 'YM':
      return months % 12;
    case 'MD':
      return dd1 >= dd0 ? dd1 - dd0 : Math.max(0, (m1 === 1 ? dim(y1 - 1, 12) : dim(y1, m1 - 1)) - dd0 + dd1);
    case 'YD': {
      let ann = serialOf(y1, m0, dd0);
      if (ann > d1) ann = serialOf(y1 - 1, m0, dd0);
      return d1 - ann;
    }
  }
  return eNum();
});
def('DATEVALUE', 'Date', 'date_text', 'The date that a text such as "12/16/2026" stands for.', (a) => {
  const x = cellOf(a[0]!);
  if (isErr(x)) return x;
  if (typeof x === 'number') return x < 0 ? eNum() : Math.floor(x);
  if (typeof x !== 'string') return eVal();
  const p = parseInput(x);
  return p.f === 'date' || p.f === 'dt' ? Math.floor(p.v as number) : eVal();
});
def('DAY', 'Date', 'serial_number', 'The day of the month, 1 to 31.', datePart((_y, _m, d) => d));
def('DAYS', 'Date', 'end_date, start_date', 'The number of days between two dates.', (a) => {
  const e = serialArg(a[0]!);
  if (isErr(e)) return e;
  const s = serialArg(a[1]!);
  return isErr(s) ? s : Math.floor(e) - Math.floor(s);
});
def('EDATE', 'Date', 'start_date, months', 'The same day a number of months before or after a date.', (a) => {
  const s = serialArg(a[0]!);
  if (isErr(s)) return s;
  const k = num(a[1]!);
  if (isErr(k)) return k;
  const [y, m, d, last] = addMonths(s, k);
  const out = serialOf(y, m, Math.min(d, last));
  return out < 0 ? eNum() : out;
});
def('EOMONTH', 'Date', 'start_date, months', 'The last day of the month a number of months before or after a date.', (a) => {
  const s = serialArg(a[0]!);
  if (isErr(s)) return s;
  const k = num(a[1]!);
  if (isErr(k)) return k;
  const [y, m, , last] = addMonths(s, k);
  const out = serialOf(y, m, last);
  return out < 0 ? eNum() : out;
});
def('HOUR', 'Date', 'serial_number', 'The hour, 0 to 23.', timePart((s) => Math.floor(s / 3600)));
def('ISOWEEKNUM', 'Date', 'date', 'The ISO week number of the year.', (a) => {
  const s = serialArg(a[0]!);
  return isErr(s) ? s : isoWeek(s);
});
def('MINUTE', 'Date', 'serial_number', 'The minute, 0 to 59.', timePart((s) => Math.floor(s / 60) % 60));
def('MONTH', 'Date', 'serial_number', 'The month, 1 (January) to 12 (December).', datePart((_y, m) => m));
def('NETWORKDAYS', 'Date', 'start_date, end_date, [holidays]', 'The number of working days (Monday to Friday) between two dates, counting both.', (a) => {
  const s = serialArg(a[0]!);
  if (isErr(s)) return s;
  const e = serialArg(a[1]!);
  if (isErr(e)) return e;
  const h = holidays(a[2]);
  if (isErr(h)) return h;
  let lo = Math.floor(s);
  let hi = Math.floor(e);
  const sign = lo > hi ? -1 : 1;
  if (sign < 0) [lo, hi] = [hi, lo];
  const full = Math.floor((hi - lo + 1) / 7);
  let n = full * 5;
  for (let d = lo + full * 7; d <= hi; d++) if (dow(d) !== 0 && dow(d) !== 6) n++;
  for (const d of h) if (d >= lo && d <= hi && dow(d) !== 0 && dow(d) !== 6) n--;
  return sign * n;
});
def('NOW', 'Date', '', 'The date and time right now.', () => toSerial(new Date()));
def('SECOND', 'Date', 'serial_number', 'The second, 0 to 59.', timePart((s) => s % 60));
def('TIME', 'Date', 'hour, minute, second', 'The time for an hour, minute and second, as a fraction of a day.', (a) => {
  const p = nargs(a, []);
  if (isErr(p)) return p;
  const t = Math.trunc(p[0]!) * 3600 + Math.trunc(p[1]!) * 60 + Math.trunc(p[2]!);
  return t < 0 ? eNum() : (t % 86400) / 86400;
});
def('TIMEVALUE', 'Date', 'time_text', 'The time that a text such as "3:30 PM" stands for.', (a) => {
  const x = cellOf(a[0]!);
  if (isErr(x)) return x;
  if (typeof x === 'number') return x - Math.floor(x);
  if (typeof x !== 'string') return eVal();
  const p = parseInput(x);
  if (p.f !== 'time' && p.f !== 'dt') return eVal();
  const v = p.v as number;
  return v - Math.floor(v);
});
def('TODAY', 'Date', '', "Today's date.", () => Math.floor(toSerial(new Date())));
def('WEEKDAY', 'Date', 'serial_number, [return_type]', 'The day of the week: 1 (Sunday) to 7 (Saturday), or other numbering by return_type.', (a) => {
  const s = serialArg(a[0]!);
  if (isErr(s)) return s;
  const t = a[1] === undefined ? 1 : num(a[1]);
  if (isErr(t)) return t;
  const w = dow(s);
  if (t === 1) return w + 1;
  if (t === 2) return ((w + 6) % 7) + 1;
  if (t === 3) return (w + 6) % 7;
  if (t >= 11 && t <= 17) return ((w - ((t - 10) % 7) + 7) % 7) + 1;
  return eNum();
});
def('WEEKNUM', 'Date', 'serial_number, [return_type]', 'The week number of the year; weeks start on Sunday (1) or Monday (2), or ISO weeks (21).', (a) => {
  const s = serialArg(a[0]!);
  if (isErr(s)) return s;
  const t = a[1] === undefined ? 1 : num(a[1]);
  if (isErr(t)) return t;
  if (t === 21) return isoWeek(s);
  const start = t === 1 ? 0 : t === 2 ? 1 : t >= 11 && t <= 17 ? (t - 10) % 7 : -1;
  if (start < 0) return eNum();
  const jan1 = serialOf(ymd(s)[0], 1, 1);
  return Math.floor((Math.floor(s) - jan1 + ((dow(jan1) - start + 7) % 7)) / 7) + 1;
});
def('WORKDAY', 'Date', 'start_date, days, [holidays]', 'The working day a number of working days before or after a date.', (a) => {
  const s = serialArg(a[0]!);
  if (isErr(s)) return s;
  const k = num(a[1]!);
  if (isErr(k)) return k;
  const h = holidays(a[2]);
  if (isErr(h)) return h;
  let left = Math.trunc(k);
  if (Math.abs(left) > 1e6) return eNum();
  const step = left < 0 ? -1 : 1;
  let d = Math.floor(s);
  while (left !== 0) {
    d += step;
    if (isWorkday(d, h)) left -= step;
  }
  return d < 0 ? eNum() : d;
});
def('YEAR', 'Date', 'serial_number', 'The year of a date.', datePart((y) => y));

/* Finance */
def('FV', 'Finance', 'rate, nper, pmt, [pv], [type]', 'The future value of an investment with regular payments.', (a) => {
  const p = nargs(a, [0, 0, 0, 0, 0]);
  if (isErr(p)) return p;
  const [r, n, pmt, pv, t] = p as [number, number, number, number, number];
  if (r === 0) return -(pv + pmt * n);
  const q = (1 + r) ** n;
  return -(pv * q + (pmt * (1 + r * (t ? 1 : 0)) * (q - 1)) / r);
});
def('IRR', 'Finance', 'values, [guess]', 'The internal rate of return of a series of cash flows.', (a) => {
  const v = nums([a[0]!]);
  if (isErr(v)) return v;
  if (!v.some((x) => x > 0) || !v.some((x) => x < 0)) return eNum();
  const g = given(a[1]) ? num(a[1]) : 0.1;
  if (isErr(g)) return g;
  let r = g;
  for (let it = 0; it < 100; it++) {
    let f = 0;
    let df = 0;
    for (let k = 0; k < v.length; k++) {
      const d = (1 + r) ** k;
      f += v[k]! / d;
      df -= (k * v[k]!) / (d * (1 + r));
    }
    if (!df) break;
    let nr = r - f / df;
    if (!Number.isFinite(nr)) break;
    if (nr <= -1) nr = (r - 1) / 2;
    if (Math.abs(nr - r) < 1e-12) return nr;
    r = nr;
  }
  return eNum();
});
def('NPER', 'Finance', 'rate, pmt, pv, [fv], [type]', 'The number of payment periods for a loan or investment.', (a) => {
  const p = nargs(a, [0, 0, 0, 0, 0]);
  if (isErr(p)) return p;
  const [r, pmt, pv, fv, t] = p as [number, number, number, number, number];
  if (r === 0) return pmt === 0 ? eNum() : -(pv + fv) / pmt;
  const z = (pmt * (1 + r * (t ? 1 : 0))) / r;
  return fin(Math.log((z - fv) / (z + pv)) / Math.log(1 + r));
});
def('NPV', 'Finance', 'rate, value1, [value2], ...', 'The net present value of future cash flows at a discount rate.', (a) => {
  const r = num(a[0]!);
  if (isErr(r)) return r;
  const v = nums(a.slice(1));
  if (isErr(v)) return v;
  return v.reduce((s, x, i) => s + x / (1 + r) ** (i + 1), 0);
});
def('PMT', 'Finance', 'rate, nper, pv, [fv], [type]', 'The regular payment for a loan at a fixed rate.', (a) => {
  const p = nargs(a, [0, 0, 0, 0, 0]);
  if (isErr(p)) return p;
  const [r, n, pv, fv, t] = p as [number, number, number, number, number];
  if (n === 0) return eNum();
  if (r === 0) return -(pv + fv) / n;
  const q = (1 + r) ** n;
  return (-(fv + pv * q) * r) / ((1 + r * (t ? 1 : 0)) * (q - 1));
});
def('PV', 'Finance', 'rate, nper, pmt, [fv], [type]', 'The present value of a series of future payments.', (a) => {
  const p = nargs(a, [0, 0, 0, 0, 0]);
  if (isErr(p)) return p;
  const [r, n, pmt, fv, t] = p as [number, number, number, number, number];
  if (r === 0) return -(fv + pmt * n);
  const q = (1 + r) ** n;
  return -(fv + (pmt * (1 + r * (t ? 1 : 0)) * (q - 1)) / r) / q;
});
def('RATE', 'Finance', 'nper, pmt, pv, [fv], [type], [guess]', 'The interest rate per period of a loan or investment.', (a) => {
  const p = nargs(a, [0, 0, 0, 0, 0, 0.1]);
  if (isErr(p)) return p;
  const [n, pmt, pv, fv, t, guess] = p as [number, number, number, number, number, number];
  const f = (r: number) => {
    if (Math.abs(r) < 1e-12) return pv + pmt * n + fv;
    const q = (1 + r) ** n;
    return pv * q + (pmt * (1 + r * (t ? 1 : 0)) * (q - 1)) / r + fv;
  };
  let r = given(a[5]) ? guess : 0.1;
  for (let it = 0; it < 100; it++) {
    const y = f(r);
    const h = 1e-7;
    const dy = (f(r + h) - f(r - h)) / (2 * h);
    if (!dy) break;
    const nr = r - y / dy;
    if (!Number.isFinite(nr) || nr <= -1) break;
    if (Math.abs(nr - r) < 1e-12) return nr;
    r = nr;
  }
  return eNum();
});

/** Every supported function, sorted by name, for autocomplete and the Insert function menu. */
export const FUNCTIONS: FnInfo[] = [...INFO].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));

const DATE_FNS: Record<string, NumFmt> = { TODAY: 'date', DATE: 'date', EDATE: 'date', EOMONTH: 'date', WORKDAY: 'date', DATEVALUE: 'date', NOW: 'dt', TIME: 'time', TIMEVALUE: 'time' };

/**
 * The format a formula's result should take when its outermost function gives a date or time,
 * so =TODAY() or =DATE(2026,12,16)+7 shows as a date, as Excel does. Undefined otherwise.
 */
export function autoFormat(raw: string): NumFmt | undefined {
  const m = /^=\s*([A-Za-z][A-Za-z0-9.]*)\(/.exec(raw);
  const f = m ? DATE_FNS[m[1]!.toUpperCase()] : undefined;
  if (!m || !f) return undefined;
  let depth = 0;
  let inStr = false;
  let i = m[0].length - 1;
  for (; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') inStr = !inStr;
    else if (!inStr && ch === '(') depth++;
    else if (!inStr && ch === ')' && --depth === 0) break;
  }
  const rest = raw.slice(i + 1).trim();
  return rest === '' || /^[+-]/.test(rest) ? f : undefined;
}

/* ---------- evaluation ---------- */

class Parser {
  i = 0;
  toks: Tok[];
  cx: Ctx;
  constructor(toks: Tok[], cx: Ctx) {
    this.toks = toks;
    this.cx = cx;
  }
  peek() {
    return this.toks[this.i];
  }
  next() {
    return this.toks[this.i++];
  }
  /** The operator at the cursor when it is one of these. */
  op(...vs: string[]): string | null {
    const t = this.peek();
    return t?.t === 'op' && vs.includes(t.v) ? t.v : null;
  }
  expr(): V {
    return this.compare();
  }
  compare(): V {
    let l = this.concat();
    for (let o = this.op('=', '<>', '<', '>', '<=', '>='); o; o = this.op('=', '<>', '<', '>', '<=', '>=')) {
      this.next();
      l = lift2(l, this.concat(), OPS[o]!);
    }
    return l;
  }
  concat(): V {
    let l = this.add();
    while (this.op('&')) {
      this.next();
      l = lift2(l, this.add(), OPS['&']!);
    }
    return l;
  }
  add(): V {
    let l = this.mul();
    for (let o = this.op('+', '-'); o; o = this.op('+', '-')) {
      this.next();
      l = lift2(l, this.mul(), OPS[o]!);
    }
    return l;
  }
  mul(): V {
    let l = this.pow();
    for (let o = this.op('*', '/'); o; o = this.op('*', '/')) {
      this.next();
      l = lift2(l, this.pow(), OPS[o]!);
    }
    return l;
  }
  pow(): V {
    let l = this.unary();
    while (this.op('^')) {
      this.next();
      l = lift2(l, this.unary(), OPS['^']!);
    }
    return l;
  }
  unary(): V {
    const o = this.op('-', '+');
    if (o) {
      this.next();
      const v = this.unary();
      return o === '-' ? lift2(-1, v, OPS['*']!) : v;
    }
    let v = this.primary();
    while (this.op('%')) {
      this.next();
      v = lift2(v, 100, OPS['/']!);
    }
    return v;
  }
  /** A block read from the sheet. */
  read(ra: number, ca: number, rb: number, cb: number): V {
    const r0 = Math.min(ra, rb);
    const c0 = Math.min(ca, cb);
    const h = Math.abs(rb - ra) + 1;
    const w = Math.abs(cb - ca) + 1;
    if (r0 < 0 || c0 < 0 || h * w > 4_000_000) return eRef();
    const memo = h * w > 1 ? this.cx.memo : undefined;
    const key = `${r0},${c0},${h},${w}`;
    const hit = memo?.get(key);
    if (hit) return hit;
    const cells: Cellv[] = new Array(h * w);
    let loop = false;
    for (let r = 0; r < h; r++)
      for (let c = 0; c < w; c++) {
        const v = this.cx.get(r0 + r, c0 + c);
        if (isErr(v) && v.code === '#CIRC!') loop = true;
        cells[r * w + c] = v;
      }
    const out = new Rng(h, w, cells, r0, c0);
    // A block caught mid-loop may read differently once the loop's cells are done, so it is not kept.
    if (memo && !loop) memo.set(key, out);
    return out;
  }
  primary(): V {
    const t = this.next();
    if (!t) throw new FErr('#ERROR!');
    switch (t.t) {
      case 'num':
        return Number(t.v);
      case 'str':
        return t.v;
      case 'bool':
        return t.v === 'TRUE';
      case 'err':
        return new FErr(t.v);
      case 'ref': {
        const p = parseRef(t.v);
        return p ? this.read(p.r, p.c, p.r, p.c) : eRef();
      }
      case 'range': {
        const [a, b] = t.v.split(':').map(parseRef);
        return a && b ? this.read(a.r, a.c, b.r, b.c) : eRef();
      }
      case 'cols': {
        const [a, b] = t.v.replace(/\$/g, '').split(':');
        return this.read(0, colIndex(a!), Math.max(1, this.cx.rows) - 1, colIndex(b!));
      }
      case 'rows': {
        const [a, b] = t.v.replace(/\$/g, '').split(':');
        return this.read(Number(a) - 1, 0, Number(b) - 1, Math.max(1, this.cx.cols) - 1);
      }
      case '(': {
        const v = this.expr();
        if (this.next()?.t !== ')') throw new FErr('#ERROR!');
        return v;
      }
      case 'fn': {
        this.next(); // (
        const args: V[] = [];
        if (this.peek()?.t !== ')') {
          for (;;) {
            const p = this.peek()?.t;
            args.push(p === ',' || p === ')' ? EMPTY : this.expr());
            if (this.peek()?.t === ',') this.next();
            else break;
          }
        }
        if (this.next()?.t !== ')') throw new FErr('#ERROR!');
        const f = FNS[t.v];
        if (!f) return new FErr('#NAME?');
        if (args.length < f.min || args.length > f.max) return eVal();
        const v = f.fn(args, this.cx);
        return typeof v === 'number' ? fin(v) : v;
      }
      default:
        throw new FErr('#ERROR!');
    }
  }
}

/** Where a formula sits and how far whole columns (A:A) and rows (1:1) reach. */
export type EvalOpts = { rows?: number; cols?: number; r?: number; c?: number };

/** Works out a formula (without its leading =). */
export function evaluate(src: string, get: Lookup, opts: EvalOpts = {}): Val | FErr {
  return run(src, { get, rows: opts.rows ?? DEF_ROWS, cols: opts.cols ?? DEF_COLS, r: opts.r ?? -1, c: opts.c ?? -1 });
}
function run(src: string, cx: Ctx): Val | FErr {
  try {
    const p = new Parser(tokenize(src), cx);
    const v = p.expr();
    if (p.i < p.toks.length) return new FErr('#ERROR!');
    const x = cellOf(v);
    return x === null ? '' : typeof x === 'number' && !Number.isFinite(x) ? eNum() : x;
  } catch (e) {
    return e instanceof FErr ? e : new FErr('#ERROR!');
  }
}

/**
 * Every cell's value, working out formulas that use other formulas, and catching loops.
 * `bounds` is the sheet's size, so whole columns and rows (A:A, 1:1) stop at its edge.
 */
export function computeAll(
  raw: (r: number, c: number) => string | undefined,
  bounds?: { rows: number; cols: number },
): (r: number, c: number) => Val | FErr | null {
  const cache = new Map<number, Val | FErr | null>();
  const busy = new Set<number>();
  const memo = new Map<string, Rng>();
  const rows = bounds?.rows ?? DEF_ROWS;
  const cols = bounds?.cols ?? DEF_COLS;
  const get = (r: number, c: number): Val | FErr | null => {
    const k = r * 32768 + c;
    const hit = cache.get(k);
    if (hit !== undefined) return hit;
    const s = raw(r, c);
    let v: Val | FErr | null;
    if (s === undefined || s === '') v = null;
    else if (!s.startsWith('=') || s.length === 1) v = literal(s);
    else {
      if (busy.has(k)) return new FErr('#CIRC!');
      busy.add(k);
      v = run(s.slice(1), { get, rows, cols, r, c, memo });
      busy.delete(k);
    }
    cache.set(k, v);
    return v;
  };
  return get;
}

/** Rewrites every reference in a formula (used when rows or columns are inserted or deleted). */
export function mapRefs(raw: string, fn: (r: number, c: number) => { r: number; c: number } | null): string {
  if (!raw.startsWith('=')) return raw;
  let out = '';
  let inStr = false;
  const re = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\w(])/y;
  for (let i = 0; i < raw.length; ) {
    const ch = raw[i]!;
    if (ch === '"') {
      inStr = !inStr;
      out += ch;
      i++;
      continue;
    }
    if (!inStr && !/[A-Za-z0-9_.]/.test(raw[i - 1] ?? '')) {
      re.lastIndex = i;
      const m = re.exec(raw);
      if (m) {
        const [all, dCol, col, dRow, row] = m;
        const to = fn(Number(row) - 1, colIndex(col!));
        out += to ? `${dCol}${colName(to.c)}${dRow}${to.r + 1}` : '#REF!';
        i += all.length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}
