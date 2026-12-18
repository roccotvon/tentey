/**
 * Writes a page as a real Word document (.docx) without a library: a .docx is a zip of a few XML
 * files. Headings, lists (bullets and numbers, nested), to-dos, quotes, callouts, code, lines,
 * tables and pictures carry over, and so do bold, italic, underline, strike, code and links.
 * Nothing here needs Electron, so it can be tried with plain Node.
 */

import { zip } from './xlsx';

/** The parts of a page this reads; anything else on it is ignored. */
export type DocxBlock = { type: string; text?: string; done?: boolean; indent?: number; src?: string; rows?: string[][] };
export type DocxPage = { title?: string; blocks: DocxBlock[]; rich?: boolean };

type Run = { t: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean; c?: boolean; a?: string };

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** The text width on a Letter page with one-inch margins: 6.5 inches, in twips and in EMU. */
const TEXT_TWIPS = 9360;
const TEXT_EMU = 5943600;
const INK = '111110';
const SOFT = 'F5F5F3';
/** Code gets its own shade, so Word doesn't merge it into a callout's box next to it. */
const CODE = 'F0F0ED';

const x = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
/** A link worth keeping: http, https or mailto. */
const okHref = (h: string) => (/^(https?:\/\/[^\s"<>]+|mailto:[^\s"<>]+)$/i.test(h.trim()) ? h.trim() : '');

/** A block's inline HTML (b, i, u, s, code, a href, br) as runs of styled text. */
function parseInline(html: string): Run[] {
  const runs: Run[] = [];
  const depth = { b: 0, i: 0, u: 0, s: 0, c: 0 };
  const links: string[] = [];
  const names: Record<string, keyof typeof depth | 'a'> = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', strike: 's', del: 's', code: 'c', a: 'a' };
  const push = (t: string) => {
    const r: Run = { t, b: depth.b > 0, i: depth.i > 0, u: depth.u > 0, s: depth.s > 0, c: depth.c > 0 };
    const a = links[links.length - 1];
    if (a) r.a = a;
    runs.push(r);
  };
  const re = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)|</gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[4] !== undefined || m[0] === '<') {
      push(m[4] !== undefined ? decode(m[4]) : '<');
      continue;
    }
    const tag = m[2]!.toLowerCase();
    const end = m[1] === '/';
    if (tag === 'br') {
      if (!end) push('\n');
      continue;
    }
    const mk = names[tag];
    if (!mk) continue;
    if (mk === 'a') {
      if (end) links.pop();
      else {
        const h = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[3] ?? '');
        links.push(h ? okHref(decode(h[1] ?? h[2] ?? '')) : '');
      }
      continue;
    }
    depth[mk] = Math.max(0, depth[mk] + (end ? -1 : 1));
  }
  // Trailing spaces and line breaks don't belong in a paragraph.
  while (runs.length) {
    const last = runs[runs.length - 1]!;
    const t = last.t.replace(/\s+$/, '');
    if (t) {
      last.t = t;
      break;
    }
    runs.pop();
  }
  return runs.filter((r) => r.t);
}
const plainOf = (runs: Run[]) => runs.map((r) => r.t).join('');

/** A picture's pixel size, read from its PNG, JPEG or GIF header. */
function pixelSize(buf: Buffer, ext: string): [number, number] | null {
  if (ext === 'png' && buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  if (ext === 'gif' && buf.length > 10) return [buf.readUInt16LE(6), buf.readUInt16LE(8)];
  if (ext === 'jpeg') {
    let p = 2;
    while (p + 9 < buf.length) {
      if (buf[p] !== 0xff) {
        p++;
        continue;
      }
      const marker = buf[p + 1]!;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        p += 2;
        continue;
      }
      const len = buf.readUInt16BE(p + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return [buf.readUInt16BE(p + 7), buf.readUInt16BE(p + 5)];
      p += 2 + len;
    }
  }
  return null;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W}">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:color w:val="${INK}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="320" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="100"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="280" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${INK}"/></w:pBdr><w:spacing w:before="120" w:after="120"/><w:ind w:left="240"/></w:pPr><w:rPr><w:color w:val="444444"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Callout"><w:name w:val="Callout"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="${SOFT}"/><w:left w:val="single" w:sz="4" w:space="8" w:color="${SOFT}"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${SOFT}"/><w:right w:val="single" w:sz="4" w:space="8" w:color="${SOFT}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${SOFT}"/><w:spacing w:before="160" w:after="160"/><w:ind w:left="160" w:right="160"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="${CODE}"/><w:left w:val="single" w:sz="4" w:space="8" w:color="${CODE}"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${CODE}"/><w:right w:val="single" w:sz="4" w:space="8" w:color="${CODE}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${CODE}"/><w:spacing w:before="160" w:after="160" w:line="240" w:lineRule="auto"/><w:ind w:left="160" w:right="160"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="40" w:after="200"/></w:pPr><w:rPr><w:color w:val="62625D"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:rPr><w:color w:val="${INK}"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="InlineCode"><w:name w:val="Inline Code"/><w:basedOn w:val="DefaultParagraphFont"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/><w:shd w:val="clear" w:color="auto" w:fill="EDEDEA"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

const BULLETS = ['•', '◦', '▪'];
const NUM_FMT = ['decimal', 'lowerLetter', 'lowerRoman'];
const levels = (bullet: boolean) =>
  Array.from({ length: 9 }, (_, k) => {
    const ind = `<w:pPr><w:ind w:left="${720 + 540 * k}" w:hanging="360"/></w:pPr>`;
    return bullet
      ? `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${BULLETS[k % 3]}"/><w:lvlJc w:val="left"/>${ind}<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:hint="default"/></w:rPr></w:lvl>`
      : `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="${NUM_FMT[k % 3]}"/><w:lvlText w:val="%${k + 1}."/><w:lvlJc w:val="left"/>${ind}</w:lvl>`;
  }).join('');

/** Builds the .docx for a page. */
export function buildDocx(page: DocxPage): Buffer {
  const rich = page.rich !== false;
  const rels: string[] = [
    `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>`,
    `<Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>`,
  ];
  const media: [string, Buffer][] = [];
  const linkIds = new Map<string, string>();
  const nextRel = () => `rId${rels.length + 1}`;
  const linkRel = (href: string) => {
    let id = linkIds.get(href);
    if (!id) {
      id = nextRel();
      rels.push(`<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${x(href)}" TargetMode="External"/>`);
      linkIds.set(href, id);
    }
    return id;
  };

  const runXml = (r: Run, extra: { b?: boolean; strike?: boolean; color?: string } = {}, link = false) => {
    const pr =
      (link ? '<w:rStyle w:val="Hyperlink"/>' : r.c ? '<w:rStyle w:val="InlineCode"/>' : '') +
      (link && r.c ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '') +
      (r.b || extra.b ? '<w:b/>' : '') +
      (r.i ? '<w:i/>' : '') +
      (r.s || extra.strike ? '<w:strike/>' : '') +
      (extra.color ? `<w:color w:val="${extra.color}"/>` : '') +
      (r.u ? '<w:u w:val="single"/>' : '');
    const body = r.t
      .split('\n')
      .map((line) =>
        line
          .split('\t')
          .map((t) => (t ? `<w:t xml:space="preserve">${x(t)}</w:t>` : ''))
          .join('<w:tab/>'),
      )
      .join('<w:br/>');
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${body}</w:r>`;
  };
  const inline = (runs: Run[], extra: { b?: boolean; strike?: boolean; color?: string } = {}) => {
    let out = '';
    for (let k = 0; k < runs.length; ) {
      const r = runs[k]!;
      if (!r.a) {
        out += runXml(r, extra);
        k++;
        continue;
      }
      let inner = '';
      let j = k;
      while (j < runs.length && runs[j]!.a === r.a) inner += runXml(runs[j++]!, extra, true);
      out += `<w:hyperlink r:id="${linkRel(r.a)}" w:history="1">${inner}</w:hyperlink>`;
      k = j;
    }
    return out;
  };
  const runsOf = (text: unknown): Run[] => {
    const s = typeof text === 'string' ? text : '';
    return rich ? parseInline(s) : s ? [{ t: s.replace(/\s+$/, '') }] : [];
  };
  const para = (pPr: string, content: string) => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${content}</w:p>`;

  // Numbered lists start again at 1 after anything that isn't a list, so each run of a list gets its own numbering.
  const nums: string[] = [];
  let listNum = 0;
  let inList = false;
  let pic = 0;

  const body: string[] = [];
  const title = typeof page.title === 'string' && page.title.trim() ? page.title.trim() : 'Untitled';
  body.push(para('<w:pStyle w:val="Title"/>', runXml({ t: title })));

  const blocks = Array.isArray(page.blocks) ? page.blocks : [];
  blocks.forEach((raw, k) => {
    const b = (raw && typeof raw === 'object' ? raw : { type: 'p' }) as DocxBlock;
    const type = String(b.type ?? 'p');
    const lv = Math.max(0, Math.min(4, Math.floor(Number(b.indent) || 0)));
    const list = type === 'li' || type === 'ol' || type === 'todo';
    if (list && !inList) {
      nums.push(`<w:num w:numId="${nums.length + 2}"><w:abstractNumId w:val="1"/>${Array.from({ length: 9 }, (_, l) => `<w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="1"/></w:lvlOverride>`).join('')}</w:num>`);
      listNum = nums.length + 1;
    }
    inList = list;
    switch (type) {
      case 'h1':
      case 'h2':
      case 'h3':
        body.push(para(`<w:pStyle w:val="Heading${type[1]}"/>`, inline(runsOf(b.text).map((r) => ({ ...r, t: r.t.replace(/\n/g, ' ') })))));
        break;
      case 'li':
      case 'ol':
        body.push(para(`<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${lv}"/><w:numId w:val="${type === 'li' ? 1 : listNum}"/></w:numPr>`, inline(runsOf(b.text))));
        break;
      case 'todo': {
        const done = !!b.done;
        const extra = done ? { strike: true, color: '888888' } : {};
        body.push(para(`<w:pStyle w:val="ListParagraph"/><w:ind w:left="${360 + 540 * lv}" w:hanging="360"/>`, runXml({ t: done ? '☑\t' : '☐\t' }) + inline(runsOf(b.text), extra)));
        break;
      }
      case 'quote':
        body.push(para('<w:pStyle w:val="Quote"/>', inline(runsOf(b.text))));
        break;
      case 'callout':
        body.push(para('<w:pStyle w:val="Callout"/>', inline(runsOf(b.text))));
        break;
      case 'code': {
        const text = typeof b.text === 'string' ? b.text : '';
        body.push(para('<w:pStyle w:val="Code"/>', runXml({ t: text.replace(/\s+$/, '') })));
        break;
      }
      case 'divider':
        body.push(para('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D0D0CC"/></w:pBdr><w:spacing w:before="120" w:after="240"/>', ''));
        break;
      case 'image': {
        const m = /^data:image\/(png|jpe?g|gif);base64,([a-z0-9+/=\s]+)$/i.exec(typeof b.src === 'string' ? b.src : '');
        const caption = runsOf(b.text);
        if (m) {
          const ext = m[1]!.toLowerCase() === 'jpg' ? 'jpeg' : m[1]!.toLowerCase();
          const data = Buffer.from(m[2]!.replace(/\s+/g, ''), 'base64');
          const size = pixelSize(data, ext);
          if (size && size[0] > 0 && size[1] > 0) {
            pic++;
            const id = nextRel();
            const name = `image${pic}.${ext}`;
            rels.push(`<Relationship Id="${id}" Type="${REL}/image" Target="media/${name}"/>`);
            media.push([`word/media/${name}`, data]);
            // 96 pixels to the inch, shrunk to fit the text width.
            let cx = size[0] * 9525;
            let cy = size[1] * 9525;
            if (cx > TEXT_EMU) {
              cy = Math.round((cy * TEXT_EMU) / cx);
              cx = TEXT_EMU;
            }
            const descr = x(plainOf(caption).replace(/\s+/g, ' ').slice(0, 250));
            const drawing =
              `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
              `<wp:docPr id="${pic}" name="Picture ${pic}" descr="${descr}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
              `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${pic}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
              `<pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
              `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
            body.push(para(`<w:keepNext/><w:spacing w:before="160" w:after="${caption.length ? 40 : 200}"/>`, drawing));
          }
        }
        if (caption.length) body.push(para('<w:pStyle w:val="Caption"/>', inline(caption)));
        break;
      }
      case 'table': {
        const src = Array.isArray(b.rows) && b.rows.length ? b.rows : [['']];
        const rows = src.map((r) => (Array.isArray(r) ? r.map((c) => (typeof c === 'string' ? c : String(c ?? ''))) : []));
        const cols = Math.max(1, ...rows.map((r) => r.length));
        const w = Math.floor(TEXT_TWIPS / cols);
        const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D8D8D4"/>`;
        const tr = rows
          .map((r, ri) => {
            const cells = Array.from({ length: cols }, (_, c) => {
              const head = ri === 0;
              const runs = (r[c] ?? '').replace(/\s+$/, '');
              return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? `<w:shd w:val="clear" w:color="auto" w:fill="${SOFT}"/>` : ''}</w:tcPr>${para('<w:spacing w:before="40" w:after="40"/>', runs ? runXml({ t: runs }, head ? { b: true } : {}) : '')}</w:tc>`;
            }).join('');
            return `<w:tr>${ri === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`;
          })
          .join('');
        body.push(
          `<w:tbl><w:tblPr><w:tblW w:w="${w * cols}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0420" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>` +
            `<w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${tr}</w:tbl>`,
        );
        // Word joins tables that touch, and wants a paragraph after the last one.
        const nx = blocks[k + 1] as DocxBlock | undefined;
        if (!nx || nx.type === 'table') body.push(para('<w:spacing w:after="0"/>', ''));
        break;
      }
      default:
        body.push(para('', inline(runsOf(b.text))));
    }
  });

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;

  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels(true)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels(false)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${nums.join('')}</w:numbering>`;

  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`;

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(title)}</dc:title><dc:creator>Tentey</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Tentey</Application></Properties>`;

  const u = (s: string) => Buffer.from(s, 'utf8');
  return zip([
    ['[Content_Types].xml', u(types)],
    ['_rels/.rels', u(rootRels)],
    ['word/document.xml', u(document)],
    ['word/_rels/document.xml.rels', u(docRels)],
    ['word/styles.xml', u(STYLES)],
    ['word/numbering.xml', u(numbering)],
    ['docProps/core.xml', u(core)],
    ['docProps/app.xml', u(appXml)],
    ...media,
  ]);
}
