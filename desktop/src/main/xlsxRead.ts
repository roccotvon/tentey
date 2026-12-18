import { inflateRawSync } from 'node:zlib';

/**
 * Reads an .xlsx workbook without a library: unzips it, then pulls each sheet's cells, formulas,
 * column widths and the look of each cell out of the XML. Shared formulas come back as their first
 * formula plus where they're copied to; the sheet editor shifts them, since it knows formulas.
 */

export type RStyle = { b?: boolean; i?: boolean; u?: boolean; s?: boolean; fmt?: string; a?: 'l' | 'c' | 'r'; w?: boolean; bg?: string; fg?: string };
export type RCell = {
  r: number;
  c: number;
  /** The stored value: a number, text, a boolean, or an error code like #DIV/0!. */
  v: string | number | boolean | null;
  /** Formula without the leading =. For a shared formula's copies, the first cell's formula and where it sits. */
  f?: string;
  from?: { r: number; c: number };
  st?: RStyle;
};
export type RSheet = { name: string; cells: RCell[]; widths: Record<number, number>; freeze?: number };

/* ---------- unzip ---------- */

function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error('This isn’t an Excel workbook.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    if (method === 0) out.set(name, Buffer.from(data));
    else if (method === 8) out.set(name, inflateRawSync(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/* ---------- XML, just enough of it ---------- */

const ent = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? ent(m[1]!) : undefined;
};
/** Every element named `name` (with or without a namespace prefix): its opening tag and inner XML. */
function* each(xml: string, name: string): Generator<{ tag: string; inner: string }> {
  const re = new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, 'g');
  for (let m = re.exec(xml); m; m = re.exec(xml)) yield { tag: m[0].slice(0, m[0].indexOf('>') + 1), inner: m[3] ?? '' };
}
const first = (xml: string, name: string) => each(xml, name).next().value as { tag: string; inner: string } | undefined;
/** The text of an <si> or <is>: every <t>, joined (rich text comes in runs). */
const textOf = (xml: string) => [...each(xml, 't')].map((t) => ent(t.inner)).join('');

const colIndex = (letters: string) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const parseRef = (ref: string) => {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(ref);
  return m ? { r: Number(m[2]) - 1, c: colIndex(m[1]!) } : null;
};

const hex = (tag?: string) => {
  const rgb = tag ? attr(tag, 'rgb') : undefined;
  return rgb && /^[0-9a-f]{8}$/i.test(rgb) ? `#${rgb.slice(2).toLowerCase()}` : undefined;
};

/** Excel's built-in number formats that matter here. */
const BUILTIN: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 5: '"$"#,##0', 6: '"$"#,##0', 7: '"$"#,##0.00', 8: '"$"#,##0.00', 9: '0%', 10: '0.00%', 14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 44: '"$"#,##0.00', 49: '@' };

function readStyles(xml: string | undefined): RStyle[] {
  if (!xml) return [];
  const fmts = new Map<number, string>();
  for (const f of each(xml, 'numFmt')) fmts.set(Number(attr(f.tag, 'numFmtId')), attr(f.tag, 'formatCode') ?? '');
  const fonts = [...each(first(xml, 'fonts')?.inner ?? '', 'font')].map(({ inner }) => {
    const u = first(inner, 'u');
    return {
      b: /<(\w+:)?b(\s|\/|>)/.test(inner) && !/<(\w+:)?b\s+val="(0|false)"/.test(inner),
      i: /<(\w+:)?i(\s|\/|>)/.test(inner) && !/<(\w+:)?i\s+val="(0|false)"/.test(inner),
      s: /<(\w+:)?strike(\s|\/|>)/.test(inner) && !/<(\w+:)?strike\s+val="(0|false)"/.test(inner),
      u: !!u && attr(u.tag, 'val') !== 'none',
      fg: hex(first(inner, 'color')?.tag),
    };
  });
  const fills = [...each(first(xml, 'fills')?.inner ?? '', 'fill')].map(({ inner }) => {
    const pf = first(inner, 'patternFill');
    return pf && attr(pf.tag, 'patternType') === 'solid' ? hex(first(pf.inner, 'fgColor')?.tag) : undefined;
  });
  return [...each(first(xml, 'cellXfs')?.inner ?? '', 'xf')].map(({ tag, inner }) => {
    const id = Number(attr(tag, 'numFmtId') ?? 0);
    const font = fonts[Number(attr(tag, 'fontId') ?? 0)];
    const al = first(inner, 'alignment');
    const h = al ? attr(al.tag, 'horizontal') : undefined;
    const st: RStyle = {};
    if (font?.b) st.b = true;
    if (font?.i) st.i = true;
    if (font?.u) st.u = true;
    if (font?.s) st.s = true;
    if (font?.fg && font.fg !== '#000000') st.fg = font.fg;
    const bg = fills[Number(attr(tag, 'fillId') ?? 0)];
    if (bg && bg !== '#ffffff') st.bg = bg;
    const fmt = id ? (fmts.get(id) ?? BUILTIN[id]) : undefined;
    if (fmt && fmt !== 'General') st.fmt = fmt;
    if (h === 'left' || h === 'center' || h === 'right') st.a = h[0] as 'l' | 'c' | 'r';
    if (al && /wrapText="(1|true)"/.test(al.tag)) st.w = true;
    return st;
  });
}

function readSheet(xml: string, shared: string[], styles: RStyle[]): Omit<RSheet, 'name'> {
  const cells: RCell[] = [];
  const masters = new Map<string, { f: string; r: number; c: number }>();
  for (const { tag, inner } of each(xml, 'c')) {
    const pos = parseRef(attr(tag, 'r') ?? '');
    if (!pos) continue;
    const t = attr(tag, 't') ?? 'n';
    const raw = first(inner, 'v')?.inner;
    let v: RCell['v'] = null;
    if (t === 's') v = raw !== undefined ? (shared[Number(raw)] ?? '') : '';
    else if (t === 'inlineStr') v = textOf(first(inner, 'is')?.inner ?? '');
    else if (t === 'b') v = raw === '1';
    else if (t === 'str' || t === 'e') v = raw !== undefined ? ent(raw) : '';
    else if (raw !== undefined && raw !== '') v = Number(raw);
    const cell: RCell = { ...pos, v };
    const fe = first(inner, 'f');
    if (fe) {
      const si = attr(fe.tag, 'si');
      const body = ent(fe.inner).trim();
      if (attr(fe.tag, 't') === 'shared' && si !== undefined) {
        if (body) masters.set(si, { f: body, ...pos });
        else {
          const m = masters.get(si);
          if (m) {
            cell.f = m.f;
            cell.from = { r: m.r, c: m.c };
          }
        }
      }
      if (body) cell.f = body;
    }
    const st = styles[Number(attr(tag, 's') ?? 0)];
    if (st && Object.keys(st).length) cell.st = st;
    if (v === null && !cell.f && !cell.st) continue;
    cells.push(cell);
  }
  const widths: Record<number, number> = {};
  for (const { tag } of each(first(xml, 'cols')?.inner ?? '', 'col')) {
    const w = Number(attr(tag, 'width'));
    if (!w) continue;
    const lo = Number(attr(tag, 'min')) - 1;
    const hi = Math.min(Number(attr(tag, 'max')) - 1, lo + 200);
    for (let c = lo; c <= hi; c++) widths[c] = Math.round(Math.min(600, Math.max(36, w * 7)));
  }
  const pane = first(xml, 'pane');
  const ySplit = pane && attr(pane.tag, 'state') === 'frozen' ? Number(attr(pane.tag, 'ySplit') ?? 0) : 0;
  return { cells, widths, ...(ySplit ? { freeze: Math.min(1, ySplit) } : {}) };
}

/** Every sheet in the workbook, in order. */
export function readXlsx(buf: Buffer): RSheet[] {
  const files = unzip(buf);
  const text = (n: string) => files.get(n)?.toString('utf8');
  const wb = text('xl/workbook.xml');
  if (!wb) throw new Error('This isn’t an Excel workbook.');
  const shared = [...each(text('xl/sharedStrings.xml') ?? '', 'si')].map((s) => textOf(s.inner));
  const styles = readStyles(text('xl/styles.xml'));
  const rels = new Map<string, string>();
  for (const { tag } of each(text('xl/_rels/workbook.xml.rels') ?? '', 'Relationship')) {
    const target = attr(tag, 'Target') ?? '';
    rels.set(attr(tag, 'Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const out: RSheet[] = [];
  for (const { tag } of each(wb, 'sheet')) {
    if (attr(tag, 'state') === 'hidden' || attr(tag, 'state') === 'veryHidden') continue;
    const path = rels.get(attr(tag, 'r:id') ?? '');
    const xml = path ? text(path) : undefined;
    if (!xml) continue;
    out.push({ name: attr(tag, 'name') ?? `Sheet${out.length + 1}`, ...readSheet(xml, shared, styles) });
  }
  return out;
}
