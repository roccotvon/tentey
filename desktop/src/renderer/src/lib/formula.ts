/**
 * Spreadsheet formulas, the Excel way: =A1+B2*2, =SUM(A1:A10), =IF(B2>100,"Over","OK"),
 * =ROUND(AVERAGE(C2:C9),2), text joined with &. References like $A$1 stay put when copied or
 * filled; A1 moves with the cell. Errors read like Excel's (#DIV/0!, #REF!, #NAME?, #VALUE!).
 */

export type Val = number | string | boolean;
export class FErr {
  constructor(public code: string) {}
  toString() {
    return this.code;
  }
}
type V = Val | FErr | V[];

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

/** Moves the relative references in a formula, for copy, paste and fill (Ctrl+D, Ctrl+R). */
export function shiftFormula(raw: string, dr: number, dc: number): string {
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
    const prev = raw[i - 1] ?? '';
    if (!inStr && !/[A-Za-z0-9_.]/.test(prev)) {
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

/* ---------- tokens ---------- */

type Tok = { t: 'num' | 'str' | 'ref' | 'range' | 'fn' | 'op' | '(' | ')' | ',' | 'bool' | 'err'; v: string };

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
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
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) {
      toks.push({ t: 'num', v: num[0] });
      i += num[0].length;
      continue;
    }
    const range = /^\$?[A-Za-z]{1,3}\$?\d{1,7}:\$?[A-Za-z]{1,3}\$?\d{1,7}/.exec(src.slice(i));
    if (range) {
      toks.push({ t: 'range', v: range[0] });
      i += range[0].length;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (word) {
      const w = word[0];
      i += w.length;
      if (src[i] === '(') toks.push({ t: 'fn', v: w.toUpperCase() });
      else if (/^(TRUE|FALSE)$/i.test(w)) toks.push({ t: 'bool', v: w.toUpperCase() });
      else if (/^\$?[A-Za-z]{1,3}\$?\d{1,7}$/.test(w)) toks.push({ t: 'ref', v: w });
      else toks.push({ t: 'err', v: '#NAME?' });
      continue;
    }
    if (ch === '$') {
      const ref = /^\$?[A-Za-z]{1,3}\$?\d{1,7}/.exec(src.slice(i));
      if (ref) {
        const r2 = /^\$?[A-Za-z]{1,3}\$?\d{1,7}:\$?[A-Za-z]{1,3}\$?\d{1,7}/.exec(src.slice(i));
        toks.push(r2 ? { t: 'range', v: r2[0] } : { t: 'ref', v: ref[0] });
        i += (r2 ?? ref)[0].length;
        continue;
      }
    }
    if (ch === '#') {
      const e = /^#[A-Z/0!?]+[!?]?/.exec(src.slice(i));
      toks.push({ t: 'err', v: e?.[0] ?? '#VALUE!' });
      i += e?.[0].length ?? 1;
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

/* ---------- evaluation ---------- */

export type Lookup = (r: number, c: number) => Val | FErr | null;

const isErr = (v: unknown): v is FErr => v instanceof FErr;
const flat = (vs: V[]): (Val | FErr)[] => vs.flatMap((v) => (Array.isArray(v) ? flat(v) : [v]));
function num(v: V): number | FErr {
  if (isErr(v)) return v;
  if (Array.isArray(v)) return v.length === 1 ? num(v[0]!) : new FErr('#VALUE!');
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === '') return 0;
  const n = Number(v.replace(/,/g, ''));
  return Number.isFinite(n) ? n : new FErr('#VALUE!');
}
const str = (v: V): string | FErr => (isErr(v) ? v : Array.isArray(v) ? (v.length ? str(v[0]!) : '') : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));
const truthy = (v: V): boolean | FErr => {
  if (isErr(v)) return v;
  if (typeof v === 'string') return v.toUpperCase() === 'TRUE' ? true : v.toUpperCase() === 'FALSE' ? false : v !== '';
  const n = num(v);
  return isErr(n) ? n : n !== 0;
};
const nums = (args: V[]) => flat(args).filter((v) => typeof v === 'number' || isErr(v)) as (number | FErr)[];

const FNS: Record<string, (args: V[]) => V> = {
  SUM: (a) => nums(a).reduce<number | FErr>((s, v) => (isErr(s) ? s : isErr(v) ? v : s + v), 0),
  AVERAGE: (a) => {
    const n = nums(a);
    const e = n.find(isErr);
    if (e) return e;
    return n.length ? (n as number[]).reduce((s, v) => s + v, 0) / n.length : new FErr('#DIV/0!');
  },
  MIN: (a) => (nums(a).find(isErr) ?? (nums(a).length ? Math.min(...(nums(a) as number[])) : 0)),
  MAX: (a) => (nums(a).find(isErr) ?? (nums(a).length ? Math.max(...(nums(a) as number[])) : 0)),
  COUNT: (a) => flat(a).filter((v) => typeof v === 'number').length,
  COUNTA: (a) => flat(a).filter((v) => v !== '' && v !== null).length,
  PRODUCT: (a) => nums(a).reduce<number | FErr>((s, v) => (isErr(s) ? s : isErr(v) ? v : s * v), 1),
  MEDIAN: (a) => {
    const n = (nums(a).filter((v) => !isErr(v)) as number[]).sort((x, y) => x - y);
    if (!n.length) return new FErr('#NUM!');
    const m = Math.floor(n.length / 2);
    return n.length % 2 ? n[m]! : (n[m - 1]! + n[m]!) / 2;
  },
  ROUND: (a) => {
    const x = num(a[0] ?? 0);
    const d = num(a[1] ?? 0);
    if (isErr(x)) return x;
    if (isErr(d)) return d;
    const f = 10 ** d;
    return Math.round(x * f) / f;
  },
  ABS: (a) => {
    const x = num(a[0] ?? 0);
    return isErr(x) ? x : Math.abs(x);
  },
  SQRT: (a) => {
    const x = num(a[0] ?? 0);
    return isErr(x) ? x : x < 0 ? new FErr('#NUM!') : Math.sqrt(x);
  },
  POWER: (a) => {
    const x = num(a[0] ?? 0);
    const y = num(a[1] ?? 0);
    return isErr(x) ? x : isErr(y) ? y : x ** y;
  },
  IF: (a) => {
    const c = truthy(a[0] ?? false);
    if (isErr(c)) return c;
    return c ? (a[1] ?? true) : (a[2] ?? false);
  },
  IFERROR: (a) => (isErr(a[0]) ? (a[1] ?? '') : (a[0] ?? '')),
  AND: (a) => {
    for (const v of flat(a)) {
      const t = truthy(v);
      if (isErr(t)) return t;
      if (!t) return false;
    }
    return true;
  },
  OR: (a) => {
    for (const v of flat(a)) {
      const t = truthy(v);
      if (isErr(t)) return t;
      if (t) return true;
    }
    return false;
  },
  NOT: (a) => {
    const t = truthy(a[0] ?? false);
    return isErr(t) ? t : !t;
  },
  CONCAT: (a) => {
    let s = '';
    for (const v of flat(a)) {
      const x = str(v);
      if (isErr(x)) return x;
      s += x;
    }
    return s;
  },
  LEN: (a) => {
    const s = str(a[0] ?? '');
    return isErr(s) ? s : s.length;
  },
  UPPER: (a) => {
    const s = str(a[0] ?? '');
    return isErr(s) ? s : s.toUpperCase();
  },
  LOWER: (a) => {
    const s = str(a[0] ?? '');
    return isErr(s) ? s : s.toLowerCase();
  },
  TRIM: (a) => {
    const s = str(a[0] ?? '');
    return isErr(s) ? s : s.trim().replace(/\s+/g, ' ');
  },
  TODAY: () => new Date().toLocaleDateString(),
  NOW: () => new Date().toLocaleString(),
};
FNS.AVG = FNS.AVERAGE!;
FNS.CONCATENATE = FNS.CONCAT!;

class Parser {
  i = 0;
  constructor(
    private toks: Tok[],
    private get: Lookup,
  ) {}
  peek() {
    return this.toks[this.i];
  }
  next() {
    return this.toks[this.i++];
  }
  expr(): V {
    return this.compare();
  }
  compare(): V {
    let l = this.concat();
    for (let t = this.peek(); t?.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.v); t = this.peek()) {
      this.next();
      const r = this.concat();
      if (isErr(l)) return l;
      if (isErr(r)) return r;
      const a = Array.isArray(l) ? l[0]! : l;
      const b = Array.isArray(r) ? r[0]! : r;
      const x = typeof a === 'string' ? a.toLowerCase() : a;
      const y = typeof b === 'string' ? b.toLowerCase() : b;
      l = t.v === '=' ? x === y : t.v === '<>' ? x !== y : t.v === '<' ? x < y : t.v === '>' ? x > y : t.v === '<=' ? x <= y : x >= y;
    }
    return l;
  }
  concat(): V {
    let l = this.add();
    while (this.peek()?.t === 'op' && this.peek()!.v === '&') {
      this.next();
      const r = this.add();
      const a = str(l);
      const b = str(r);
      l = isErr(a) ? a : isErr(b) ? b : a + b;
    }
    return l;
  }
  add(): V {
    let l = this.mul();
    while (this.peek()?.t === 'op' && (this.peek()!.v === '+' || this.peek()!.v === '-')) {
      const op = this.next()!.v;
      const r = this.mul();
      const a = num(l);
      const b = num(r);
      l = isErr(a) ? a : isErr(b) ? b : op === '+' ? a + b : a - b;
    }
    return l;
  }
  mul(): V {
    let l = this.pow();
    while (this.peek()?.t === 'op' && (this.peek()!.v === '*' || this.peek()!.v === '/')) {
      const op = this.next()!.v;
      const r = this.pow();
      const a = num(l);
      const b = num(r);
      l = isErr(a) ? a : isErr(b) ? b : op === '*' ? a * b : b === 0 ? new FErr('#DIV/0!') : a / b;
    }
    return l;
  }
  pow(): V {
    let l = this.unary();
    while (this.peek()?.t === 'op' && this.peek()!.v === '^') {
      this.next();
      const r = this.unary();
      const a = num(l);
      const b = num(r);
      l = isErr(a) ? a : isErr(b) ? b : a ** b;
    }
    return l;
  }
  unary(): V {
    const t = this.peek();
    if (t?.t === 'op' && (t.v === '-' || t.v === '+')) {
      this.next();
      const v = num(this.unary());
      return isErr(v) ? v : t.v === '-' ? -v : v;
    }
    let v = this.primary();
    while (this.peek()?.t === 'op' && this.peek()!.v === '%') {
      this.next();
      const n = num(v);
      v = isErr(n) ? n : n / 100;
    }
    return v;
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
        if (!p) return new FErr('#REF!');
        return this.get(p.r, p.c) ?? '';
      }
      case 'range': {
        const [a, b] = t.v.split(':').map(parseRef);
        if (!a || !b) return new FErr('#REF!');
        const out: V[] = [];
        for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++)
          for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) {
            const v = this.get(r, c);
            out.push(v === null ? '' : v);
          }
        // Empty cells don't count in SUM, AVERAGE or COUNT, just as in Excel.
        return out.filter((v) => v !== '');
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
            args.push(this.expr());
            if (this.peek()?.t === ',') this.next();
            else break;
          }
        }
        if (this.next()?.t !== ')') throw new FErr('#ERROR!');
        const fn = FNS[t.v];
        return fn ? fn(args) : new FErr('#NAME?');
      }
      default:
        throw new FErr('#ERROR!');
    }
  }
}

/** Works out a formula (without its leading =). */
export function evaluate(src: string, get: Lookup): Val | FErr {
  try {
    const p = new Parser(tokenize(src), get);
    const v = p.expr();
    if (p.i < (p as unknown as { toks: Tok[] }).toks.length) return new FErr('#ERROR!');
    const one = Array.isArray(v) ? (v.length === 1 ? v[0]! : new FErr('#VALUE!')) : v;
    return Array.isArray(one) ? new FErr('#VALUE!') : one;
  } catch (e) {
    return e instanceof FErr ? e : new FErr('#ERROR!');
  }
}

/** What a typed value is: a number stays a number ("1,200" and "12%" too), anything else is text. */
export function literal(raw: string): Val {
  const t = raw.trim();
  if (t === '') return '';
  if (/^(true|false)$/i.test(t)) return t.toUpperCase() === 'TRUE';
  const pct = /^(-?[\d,]*\.?\d+)%$/.exec(t);
  if (pct) return Number(pct[1]!.replace(/,/g, '')) / 100;
  const n = /^-?(\d{1,3}(,\d{3})+|\d*)(\.\d+)?$/.test(t) ? Number(t.replace(/,/g, '')) : NaN;
  return Number.isFinite(n) && t !== '-' && t !== '.' ? n : raw;
}

/** Shows a value the way a cell would. */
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

/** Every cell's value, working out formulas that use other formulas, and catching loops. */
export function computeAll(raw: (r: number, c: number) => string | undefined): (r: number, c: number) => Val | FErr | null {
  const cache = new Map<string, Val | FErr | null>();
  const busy = new Set<string>();
  const get = (r: number, c: number): Val | FErr | null => {
    const k = `${r},${c}`;
    if (cache.has(k)) return cache.get(k)!;
    const s = raw(r, c);
    if (s === undefined || s === '') return null;
    if (!s.startsWith('=') || s.length === 1) {
      const v = literal(s);
      cache.set(k, v);
      return v;
    }
    if (busy.has(k)) return new FErr('#CIRC!');
    busy.add(k);
    const v = evaluate(s.slice(1), get);
    busy.delete(k);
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
