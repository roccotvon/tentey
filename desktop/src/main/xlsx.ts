/**
 * Writes a real .xlsx workbook (one sheet) without a library: an .xlsx is a zip of a few XML files.
 * Numbers stay numbers, formulas keep their formula (with the last value Tentey worked out, so
 * Excel shows it before recalculating), and the look carries over: bold, italic, underline,
 * strikethrough, number formats, alignment, wrapping, fill and text colours, and a frozen top row.
 */

export type XStyle = {
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  /** Excel number format code, such as "#,##0.00" or "m/d/yyyy". */
  fmt?: string;
  a?: 'l' | 'c' | 'r';
  w?: boolean;
  /** #rrggbb */
  bg?: string;
  fg?: string;
};
export type XCell = { v: string | number | boolean | null; f?: string } & XStyle;
export type XSheet = { name: string; rows: XCell[][]; widths: number[]; freeze?: number };

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const colName = (c: number) => {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const argb = (hex?: string) => (hex && /^#[0-9a-f]{6}$/i.test(hex) ? `FF${hex.slice(1).toUpperCase()}` : null);

/** Every distinct look gets one entry in styles.xml; cells point at it by number. */
class Styles {
  fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  fmts: string[] = [];
  xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private seen = new Map<string, number>();
  private idx(list: string[], item: string) {
    const i = list.indexOf(item);
    if (i >= 0) return i;
    list.push(item);
    return list.length - 1;
  }
  /** Built-in format numbers Excel knows without a definition. */
  private static BUILTIN: Record<string, number> = { General: 0, '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, 'm/d/yyyy': 14, 'd-mmm-yy': 15, 'h:mm AM/PM': 18, 'm/d/yyyy h:mm': 22, '@': 49 };
  id(c: XStyle): number {
    const key = JSON.stringify([c.b, c.i, c.u, c.s, c.fmt, c.a, c.w, c.bg, c.fg]);
    const hit = this.seen.get(key);
    if (hit !== undefined) return hit;
    const fg = argb(c.fg);
    const font = `<font>${c.b ? '<b/>' : ''}${c.i ? '<i/>' : ''}${c.s ? '<strike/>' : ''}${c.u ? '<u/>' : ''}<sz val="11"/>${fg ? `<color rgb="${fg}"/>` : ''}<name val="Calibri"/></font>`;
    const fontId = this.idx(this.fonts, font);
    const bg = argb(c.bg);
    const fillId = bg ? this.idx(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="${bg}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    let numFmtId = 0;
    if (c.fmt && c.fmt !== 'General') numFmtId = Styles.BUILTIN[c.fmt] ?? 164 + this.idx(this.fmts, c.fmt);
    const align = c.a || c.w ? `<alignment${c.a ? ` horizontal="${{ l: 'left', c: 'center', r: 'right' }[c.a]}"` : ''}${c.w ? ' wrapText="1" vertical="top"' : ''}/>` : '';
    const xf = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ''}${fontId ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${align ? ' applyAlignment="1">' + align + '</xf>' : '/>'}`;
    const id = this.idx(this.xfs, xf);
    this.seen.set(key, id);
    return id;
  }
  xml() {
    const fmts = this.fmts.length ? `<numFmts count="${this.fmts.length}">${this.fmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${fmts}<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts><fills count="${this.fills.length}">${this.fills.join('')}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

function sheetXml(sh: XSheet, st: Styles): string {
  const cols = sh.widths.length
    ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(4, Math.round((w / 7) * 100) / 100)}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const rows = sh.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          if (!cell) return '';
          const id = st.id(cell);
          if (cell.v === null && !cell.f && !id) return '';
          const ref = `${colName(c)}${r + 1}`;
          const s = id ? ` s="${id}"` : '';
          const f = cell.f ? `<f>${esc(cell.f)}</f>` : '';
          if (cell.v === null && !cell.f) return `<c r="${ref}"${s}/>`;
          if (typeof cell.v === 'number' && Number.isFinite(cell.v)) return `<c r="${ref}"${s}>${f}<v>${cell.v}</v></c>`;
          if (typeof cell.v === 'boolean') return `<c r="${ref}"${s} t="b">${f}<v>${cell.v ? 1 : 0}</v></c>`;
          if (cell.f) return `<c r="${ref}"${s} t="str">${f}<v>${esc(String(cell.v ?? ''))}</v></c>`;
          return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(String(cell.v ?? ''))}</t></is></c>`;
        })
        .join('');
      return cells ? `<row r="${r + 1}">${cells}</row>` : '';
    })
    .join('');
  const view = sh.freeze ? `<sheetView workbookViewId="0"><pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView>` : '<sheetView workbookViewId="0"/>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews>${view}</sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

export function buildXlsx(sh: XSheet): Buffer {
  const name = esc(sh.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Sheet1');
  const st = new Styles();
  const sheet = sheetXml(sh, st);
  const files: [string, string][] = [
    [
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets><calcPr fullCalcOnLoad="1"/></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    ['xl/styles.xml', st.xml()],
    ['xl/worksheets/sheet1.xml', sheet],
  ];
  return zip(files.map(([n, s]) => [n, Buffer.from(s, 'utf8')]));
}

/* ---------- A zip with stored (uncompressed) entries ---------- */

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(entries: [string, Buffer][]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, n, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
