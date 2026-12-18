/**
 * Docs: pages (written like Notion, one block per line) and sheets (a grid like Excel). They're
 * kept on this computer for now, saved as you type.
 */

export type BlockType = 'p' | 'h1' | 'h2' | 'h3' | 'li' | 'ol' | 'todo' | 'quote' | 'code' | 'divider' | 'callout' | 'image' | 'table';
export type Block = {
  id: string;
  type: BlockType;
  /** Plain text, or (when the page is `rich`) inline HTML limited to b, i, u, s, code and a href. */
  text: string;
  done?: boolean;
  /** List nesting, 0 to 4. */
  indent?: number;
  /** An image block's picture, as a data URL, and its caption in `text`. */
  src?: string;
  /** A table block's cells, rows of plain text; the first row is the header. */
  rows?: string[][];
};
/** `rich`: block text is inline HTML. Older pages are plain text and get converted when opened. */
export type Page = { id: string; kind: 'page'; title: string; updatedAt: number; blocks: Block[]; rich?: true };

/** How a cell's number shows: number with separators, currency, percent, date, time, date and time, or text as typed. */
export type NumFmt = 'num' | 'cur' | 'pct' | 'date' | 'time' | 'dt' | 'text';
export type Cell = {
  /** What was typed: a value, or a formula starting with =. */
  v: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  /** Alignment; numbers go right and text left when unset. */
  a?: 'l' | 'c' | 'r';
  f?: NumFmt;
  /** Decimal places for num, cur and pct. */
  d?: number;
  /** Fill and text colour, as #rrggbb. */
  bg?: string;
  fg?: string;
  /** Wrap long text onto more lines. */
  w?: boolean;
};
export type Sheet = {
  id: string;
  kind: 'sheet';
  title: string;
  updatedAt: number;
  cells: Record<string, Cell>;
  widths: Record<number, number>;
  rows: number;
  cols: number;
  /** Rows kept on screen while scrolling (0 or 1). */
  freeze?: number;
};

export type Doc = Page | Sheet;
export type DocMeta = { id: string; kind: 'page' | 'sheet'; title: string; updatedAt: number };

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
export const newBlock = (type: BlockType = 'p', text = ''): Block => ({ id: uid(), type, text });

export function newPage(): Page {
  return { id: uid(), kind: 'page', title: '', updatedAt: Date.now(), blocks: [newBlock()], rich: true };
}
export function newSheet(): Sheet {
  return { id: uid(), kind: 'sheet', title: '', updatedAt: Date.now(), cells: {}, widths: {}, rows: 100, cols: 26 };
}

export const listDocs = () => window.tentey.docs.list();
export const getDoc = async (id: string) => (await window.tentey.docs.get(id)) as Doc | null;
export const removeDoc = (id: string) => window.tentey.docs.remove(id);

/** Saves a doc a moment after the last change, so typing doesn't write on every key. */
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const latest = new Map<string, Doc>();
export function saveSoon(doc: Doc, onSaved?: () => void) {
  latest.set(doc.id, doc);
  clearTimeout(timers.get(doc.id));
  timers.set(
    doc.id,
    setTimeout(() => {
      timers.delete(doc.id);
      const d = latest.get(doc.id);
      latest.delete(doc.id);
      if (d) void window.tentey.docs.save(d).then(onSaved);
    }, 400),
  );
}
/** Writes anything waiting, right away (switching docs, closing). */
export function flushSaves() {
  for (const [id, t] of timers) {
    clearTimeout(t);
    const d = latest.get(id);
    if (d) void window.tentey.docs.save(d);
  }
  timers.clear();
  latest.clear();
}

export const docTitle = (d: { title: string; kind: string }) => d.title.trim() || (d.kind === 'sheet' ? 'Untitled sheet' : 'Untitled');

/* ----- A page's text: runs of characters that share the same styles ----- */

/** A stretch of text with one set of styles: bold, italic, underline, strike, code, and a link. */
export type Run = { t: string; b?: true; i?: true; u?: true; s?: true; c?: true; a?: string };
export type Mark = 'b' | 'i' | 'u' | 's' | 'c' | 'a';
/** The order styles nest in when written out as HTML, outermost first. */
const MARKS: Mark[] = ['a', 'b', 'i', 'u', 's', 'c'];
const TAG: Record<Mark, string> = { a: 'a', b: 'b', i: 'i', u: 'u', s: 's', c: 'code' };

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#' ? codePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e.toLowerCase()] ?? m),
  );

/** A link's address if it's safe to keep (http, https or mailto), adding https:// to a bare domain. */
export function safeHref(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  if (/^mailto:/i.test(s)) return /^mailto:[^<>"]+$/i.test(s) ? s : null;
  let url = s;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[^@/:]+@[^@/:]+\.[a-z]{2,}$/i.test(s)) return `mailto:${s}`;
    if (!/^([\w-]+\.)+[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(s) && !/^localhost(:\d+)?([/?#].*)?$/i.test(s)) return null;
    url = `https://${s}`;
  }
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const same = (x: Run, y: Run) => x.b === y.b && x.i === y.i && x.u === y.u && x.s === y.s && x.c === y.c && x.a === y.a;
/** Drops empty runs and joins neighbours that look the same. */
export function normRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.t) continue;
    const last = out[out.length - 1];
    if (last && same(last, r)) out[out.length - 1] = { ...last, t: last.t + r.t };
    else out.push(r);
  }
  return out;
}

/** Runs as the small HTML a page keeps: b, i, u, s, code, a href, and br for a new line. */
export function runsToHtml(runs: Run[]): string {
  let out = '';
  const open: Mark[] = [];
  let href: string | undefined;
  const close = (k: number) => {
    while (open.length > k) out += `</${TAG[open.pop()!]}>`;
  };
  for (const r of normRuns(runs)) {
    let k = 0;
    while (k < open.length && r[open[k]!] && (open[k] !== 'a' || r.a === href)) k++;
    close(k);
    for (const m of MARKS) {
      if (!r[m] || open.includes(m)) continue;
      if (m === 'a') href = r.a;
      out += m === 'a' ? `<a href="${escAttr(r.a!)}">` : `<${TAG[m]}>`;
      open.push(m);
    }
    out += escapeHtml(r.t).replace(/\n/g, '<br>');
  }
  close(0);
  return out;
}

const NAMES: Record<string, Mark> = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', ins: 'u', s: 's', strike: 's', del: 's', code: 'c', a: 'a' };
/** Reads a block's HTML back into runs. Anything but the allowed tags is dropped, keeping its text. */
export function parseInline(html: string): Run[] {
  const runs: Run[] = [];
  const depth: Record<Exclude<Mark, 'a'>, number> = { b: 0, i: 0, u: 0, s: 0, c: 0 };
  const links: string[] = [];
  const push = (t: string) => {
    const r: Run = { t };
    for (const m of ['b', 'i', 'u', 's', 'c'] as const) if (depth[m] > 0) r[m] = true;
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
    const mk = NAMES[tag];
    if (!mk) continue;
    if (mk === 'a') {
      if (end) links.pop();
      else {
        const h = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[3] ?? '');
        links.push(h ? (safeHref(decode(h[1] ?? h[2] ?? '')) ?? '') : '');
      }
      continue;
    }
    depth[mk] = Math.max(0, depth[mk] + (end ? -1 : 1));
  }
  return normRuns(runs);
}

export const runsText = (runs: Run[]) => runs.map((r) => r.t).join('');
/** A block's words without their styles. */
export const inlineText = (html: string) => runsText(parseInline(html));
/** Cleans a block's HTML down to the allowed tags, in one canonical form. */
export const cleanInline = (html: string) => runsToHtml(parseInline(html));

/** The runs between two character offsets (a new line counts as one character). */
export function sliceRuns(runs: Run[], from: number, to = Infinity): Run[] {
  const out: Run[] = [];
  let pos = 0;
  for (const r of runs) {
    const end = pos + r.t.length;
    const a = Math.max(from, pos);
    const z = Math.min(to, end);
    if (z > a) out.push({ ...r, t: r.t.slice(a - pos, z - pos) });
    pos = end;
  }
  return out;
}
export const cutRuns = (runs: Run[], from: number, to: number) => normRuns([...sliceRuns(runs, 0, from), ...sliceRuns(runs, to)]);
export const insertRuns = (runs: Run[], at: number, add: Run[]) => normRuns([...sliceRuns(runs, 0, at), ...add, ...sliceRuns(runs, at)]);
/** Turns a style on or off between two offsets; for a link, `on` is the address (or false to remove it). */
export function markRuns(runs: Run[], from: number, to: number, mark: Mark, on: boolean | string): Run[] {
  const mid = sliceRuns(runs, from, to).map((r) => {
    const n: Run = { ...r };
    if (!on) delete n[mark];
    else if (mark === 'a') n.a = String(on);
    else n[mark] = true;
    return n;
  });
  return normRuns([...sliceRuns(runs, 0, from), ...mid, ...sliceRuns(runs, to)]);
}
/** Whether every character between two offsets has a style; with nothing selected, the character before the caret. */
export function hasMark(runs: Run[], from: number, to: number, mark: Mark): boolean {
  if (from === to) {
    const r = sliceRuns(runs, Math.max(0, from - 1), from)[0] ?? sliceRuns(runs, from, from + 1)[0];
    return !!r?.[mark];
  }
  const part = sliceRuns(runs, from, to).filter((r) => r.t !== '\n');
  return part.length > 0 && part.every((r) => !!r[mark]);
}
/** The whole link the caret or selection sits in, if any. */
export function linkAround(runs: Run[], from: number, to: number): { from: number; to: number; href: string } | null {
  let pos = 0;
  const spans = runs.map((r) => {
    const s = pos;
    pos += r.t.length;
    return { s, e: pos, a: r.a };
  });
  let k = spans.findIndex((x) => x.a && x.s <= from && from < x.e);
  if (k < 0) k = spans.findIndex((x) => x.a && x.s < from && from <= x.e);
  if (k < 0) return null;
  const href = spans[k]!.a!;
  let a = k;
  let z = k;
  while (a > 0 && spans[a - 1]!.a === href) a--;
  while (z < spans.length - 1 && spans[z + 1]!.a === href) z++;
  return { from: Math.min(spans[a]!.s, from), to: Math.max(spans[z]!.e, to), href };
}
/** Runs without trailing spaces and new lines. */
function trimRuns(runs: Run[]): Run[] {
  const t = runsText(runs);
  const keep = t.replace(/\s+$/, '').length;
  return keep < t.length ? sliceRuns(runs, 0, keep) : runs;
}

/** Turns markdown's inline marks (**bold**, *italic*, `code`, ~~strike~~, [text](url)) into a block's HTML. */
export function mdInline(md: string): string {
  const codes: string[] = [];
  const s = escapeHtml(md)
    .replace(/`([^`\n]+)`/g, (_, c: string) => `\u0000${codes.push(c) - 1}\u0000`)
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, t: string, u: string) => {
      const h = safeHref(decode(u));
      return h ? `<a href="${escAttr(h)}">${t}</a>` : m;
    })
    .replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+?)__/g, '<b>$1</b>')
    .replace(/~~([^~\n]+?)~~/g, '<s>$1</s>')
    .replace(/(^|[^*\w])\*([^*\s](?:[^*\n]*?[^*\s])?)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/(^|[^_\w])_([^_\s](?:[^_\n]*?[^_\s])?)_(?!\w)/g, '$1<i>$2</i>')
    .replace(/&lt;u&gt;(.+?)&lt;\/u&gt;/g, '<u>$1</u>')
    .replace(/\u0000(\d+)\u0000/g, (_, n: string) => `<code>${codes[Number(n)] ?? ''}</code>`);
  return cleanInline(s);
}

/** A block's HTML as markdown: **bold**, *italic*, ~~strike~~, `code`, [text](url); underline stays as <u>. */
export function inlineMarkdown(html: string): string {
  return trimRuns(parseInline(html))
    .map((r) => {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.t)!;
      let core = m[2]!;
      if (!core) return r.t;
      core = r.c ? (core.includes('`') ? `\`\` ${core} \`\`` : `\`${core}\``) : core.replace(/([\\`*_~[\]])/g, '\\$1');
      if (r.s) core = `~~${core}~~`;
      if (r.i) core = `*${core}*`;
      if (r.b) core = `**${core}**`;
      if (r.u) core = `<u>${core}</u>`;
      if (r.a) core = `[${core}](${r.a.replace(/[()\s]/g, encodeURIComponent)})`;
      return m[1] + core + m[3];
    })
    .join('');
}

/** Older pages kept plain text; this turns their text into inline HTML (code and tables stay plain). */
export function migratePage(p: Page): Page {
  if (p.rich) return p;
  return { ...p, rich: true, blocks: p.blocks.map((b) => (b.type === 'code' || b.type === 'table' ? b : { ...b, text: escapeHtml(b.text).replace(/\n/g, '<br>') })) };
}

export const isList = (t?: BlockType) => t === 'li' || t === 'ol' || t === 'todo';
/** Each numbered item's number, counted per indent level and starting over after anything that isn't a list. */
export function listNumbers(blocks: Block[]): number[] {
  const count: number[] = [];
  return blocks.map((b) => {
    if (!isList(b.type)) {
      count.length = 0;
      return 0;
    }
    const lv = b.indent ?? 0;
    count.length = lv + 1;
    if (b.type !== 'ol') {
      count[lv] = 0;
      return 0;
    }
    count[lv] = (count[lv] ?? 0) + 1;
    return count[lv];
  });
}
const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
/** A numbered item's label at an indent level, like Word: 1. then a. then i., and round again. */
export function olLabel(n: number, level: number): string {
  const k = level % 3;
  if (k === 1) {
    let s = '';
    for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(97 + ((x - 1) % 26)) + s;
    return `${s}.`;
  }
  if (k === 2) {
    let s = '';
    let x = n;
    for (const [v, r] of ROMAN) while (x >= v) (s += r), (x -= v);
    return `${s}.`;
  }
  return `${n}.`;
}

/** How many words a page has, for the footer under it. */
export function pageWords(page: Page): number {
  const p = migratePage(page);
  let n = 0;
  const count = (s: string) => (n += (s.match(/[\p{L}\p{N}]+(?:['’.\-][\p{L}\p{N}]+)*/gu) ?? []).length);
  for (const b of p.blocks) {
    if (b.type === 'table') (b.rows ?? []).forEach((r) => r.forEach(count));
    else if (b.type === 'code') count(b.text);
    else if (b.type !== 'divider') count(inlineText(b.text));
  }
  return n;
}

const tableRows = (b: Block) => {
  const rows = b.rows?.length ? b.rows : [['']];
  const w = Math.max(1, ...rows.map((r) => r.length));
  return rows.map((r) => Array.from({ length: w }, (_, c) => r[c] ?? ''));
};

/** Blocks from pasted text, read as markdown: headings, lists (two spaces a level), to-dos, quotes, code fences, lines and pipe tables. */
export function markdownBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  const row = (l: string) => /^\s*\|.*\|\s*$/.test(l);
  const cells = (l: string) =>
    l
      .trim()
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, '|'));
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k]!.replace(/^\t+/, (t) => '  '.repeat(t.length));
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      for (k++; k < lines.length && !/^\s*```/.test(lines[k]!); k++) body.push(lines[k]!);
      out.push(newBlock('code', body.join('\n')));
      continue;
    }
    if (row(line) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[k + 1] ?? '')) {
      const rows = [cells(line)];
      for (k += 2; k < lines.length && row(lines[k]!); k++) rows.push(cells(lines[k]!));
      k--;
      out.push({ ...newBlock('table'), rows: tableRows({ ...newBlock('table'), rows }) });
      continue;
    }
    const sp = /^ */.exec(line)![0].length;
    const s = line.slice(sp);
    const lv = Math.min(4, Math.floor(sp / 2));
    const list = (type: BlockType, t: string, extra: Partial<Block> = {}): Block => ({ ...newBlock(type, mdInline(t)), ...(lv ? { indent: lv } : {}), ...extra });
    let m: RegExpExecArray | null;
    if ((m = /^(#{1,3}) (.*)$/.exec(s))) out.push(newBlock(`h${m[1]!.length}` as BlockType, mdInline(m[2]!)));
    else if ((m = /^[-*+] \[([ xX])\] (.*)$/.exec(s))) out.push(list('todo', m[2]!, { done: m[1] !== ' ' }));
    else if ((m = /^[-*+•] (.*)$/.exec(s))) out.push(list('li', m[1]!));
    else if ((m = /^\d+[.)] (.*)$/.exec(s))) out.push(list('ol', m[1]!));
    else if ((m = /^> ?(.*)$/.exec(s))) out.push(newBlock('quote', mdInline(m[1]!)));
    else if (/^(---+|\*\*\*+|___+)$/.test(s.trim())) out.push(newBlock('divider'));
    else out.push(newBlock('p', mdInline(line)));
  }
  return out;
}

/** Markdown for exporting a page. Pictures can't travel in a .md file, so their caption stands in. */
export function pageMarkdown(page: Page): string {
  const p = migratePage(page);
  const nums = listNumbers(p.blocks);
  const lines = p.blocks.map((b, k) => {
    const pad = '  '.repeat(b.indent ?? 0);
    const t = (cont = '') => inlineMarkdown(b.text).replace(/\n/g, `  \n${cont}`);
    switch (b.type) {
      case 'h1':
      case 'h2':
      case 'h3':
        return `${'#'.repeat(Number(b.type[1]))} ${inlineMarkdown(b.text).replace(/\n/g, ' ')}`;
      case 'li':
        return `${pad}- ${t(`${pad}  `)}`;
      case 'ol':
        return `${pad}${nums[k]}. ${t(`${pad}   `)}`;
      case 'todo':
        return `${pad}- [${b.done ? 'x' : ' '}] ${t(`${pad}  `)}`;
      case 'quote':
      case 'callout':
        return `> ${t('> ')}`;
      case 'code':
        return `\`\`\`\n${b.text}\n\`\`\``;
      case 'divider':
        return '---';
      case 'image': {
        const cap = inlineText(b.text).trim().replace(/\s+/g, ' ').replace(/([\\*_])/g, '\\$1');
        return `*${cap || 'Image'}*`;
      }
      case 'table': {
        const rows = tableRows(b);
        const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, '<br>') || ' ';
        const line = (r: string[]) => `| ${r.map(cell).join(' | ')} |`;
        return [line(rows[0]!), `| ${rows[0]!.map(() => '---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
      }
      default:
        return t();
    }
  });
  // List items sit together; everything else gets a blank line between.
  const body = lines.reduce((out, line, i) => (i === 0 ? line : out + (isList(p.blocks[i]!.type) && isList(p.blocks[i - 1]!.type) ? '\n' : '\n\n') + line), '');
  return `# ${docTitle(p)}\n\n${body}\n`;
}

const esc = escapeHtml;
const BULLETS = ['&#8226;', '&#9702;', '&#9642;'];
const BULB =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#111110" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>';

/** A printable page, for exporting to PDF. */
export function pageHtml(page: Page): string {
  const p = migratePage(page);
  const nums = listNumbers(p.blocks);
  const body = p.blocks.map((b, k) => {
    const t = runsToHtml(trimRuns(parseInline(b.text)));
    const lv = Math.max(0, Math.min(4, b.indent ?? 0));
    const ml = lv ? ` style="margin-left:${lv * 20}pt"` : '';
    switch (b.type) {
      case 'h1':
      case 'h2':
      case 'h3':
        return `<${b.type}>${t}</${b.type}>`;
      case 'li':
        return `<div class="li"${ml}><span class="mk">${BULLETS[lv % 3]}</span><div>${t || '&nbsp;'}</div></div>`;
      case 'ol':
        return `<div class="li"${ml}><span class="mk">${olLabel(nums[k] ?? 1, lv)}</span><div>${t || '&nbsp;'}</div></div>`;
      case 'todo':
        return `<div class="li todo${b.done ? ' done' : ''}"${ml}><span class="box">${b.done ? '&#10003;' : ''}</span><div>${t || '&nbsp;'}</div></div>`;
      case 'quote':
        return `<blockquote>${t || '&nbsp;'}</blockquote>`;
      case 'callout':
        return `<div class="callout">${BULB}<div>${t || '&nbsp;'}</div></div>`;
      case 'code':
        return `<pre>${esc(b.text)}</pre>`;
      case 'divider':
        return '<hr>';
      case 'image':
        if (!b.src || !/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(b.src)) return '';
        return `<figure><img src="${b.src}" alt="">${t ? `<figcaption>${t}</figcaption>` : ''}</figure>`;
      case 'table': {
        const [head, ...rows] = tableRows(b);
        const tr = (r: string[], tag: string) => `<tr>${r.map((c) => `<${tag}>${esc(c).replace(/\n/g, '<br>') || '&nbsp;'}</${tag}>`).join('')}</tr>`;
        return `<table>${tr(head!, 'th')}${rows.map((r) => tr(r, 'td')).join('')}</table>`;
      }
      default:
        return `<p>${t || '&nbsp;'}</p>`;
    }
  });
  return `<!doctype html><meta charset="utf-8"><title>${esc(docTitle(p))}</title><style>
body{font:11pt/1.6 'Segoe UI',system-ui,sans-serif;color:#111110;max-width:680px;margin:0 auto}
h1.title{font:400 30pt/1.1 Georgia,serif;margin:0 0 18pt}
h1{font-size:20pt;margin:20pt 0 6pt}h2{font-size:15pt;margin:16pt 0 4pt}h3{font-size:12.5pt;margin:12pt 0 4pt}
p{margin:0 0 6pt}a{color:#111110;text-decoration:underline}code{font:9.5pt Consolas,monospace;background:#f0f0ed;border-radius:3px;padding:0 3pt}
.li{display:flex;gap:6pt;margin:0 0 3pt}.li .mk{flex:none;min-width:12pt;font-variant-numeric:tabular-nums}
.box{flex:none;display:inline-block;width:10pt;height:10pt;margin-top:3pt;border:1px solid #888;border-radius:3px;text-align:center;font-size:8pt;line-height:10pt}
.todo.done>div{color:#888;text-decoration:line-through}blockquote{border-left:3px solid #111110;margin:6pt 0;padding:2pt 12pt;color:#444}
.callout{display:flex;gap:9pt;margin:8pt 0;padding:10pt 12pt;border-radius:8px;background:#f5f5f3}.callout svg{flex:none;margin-top:3pt}
pre{background:#f5f5f3;border-radius:6px;padding:10pt;font:9.5pt/1.5 Consolas,monospace;white-space:pre-wrap;break-inside:avoid}hr{border:0;border-top:1px solid #ddd;margin:14pt 0}
figure{margin:10pt 0;break-inside:avoid}figure img{display:block;max-width:100%;border-radius:4px}figcaption{margin-top:4pt;font-size:9.5pt;color:#62625d}
table{border-collapse:collapse;width:100%;margin:8pt 0;break-inside:avoid}th,td{border:1px solid #d8d8d4;padding:4pt 7pt;text-align:left;vertical-align:top}th{font-weight:600;background:#f5f5f3}
</style><h1 class="title">${esc(docTitle(p))}</h1>${body.join('')}`;
}
