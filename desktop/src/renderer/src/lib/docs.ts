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
  return { id: uid(), kind: 'page', title: '', updatedAt: Date.now(), blocks: [newBlock()] };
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

/** Markdown for exporting a page. */
export function pageMarkdown(p: Page): string {
  let n = 0;
  const lines = p.blocks.map((b) => {
    if (b.type !== 'ol') n = 0;
    switch (b.type) {
      case 'h1':
        return `# ${b.text}`;
      case 'h2':
        return `## ${b.text}`;
      case 'h3':
        return `### ${b.text}`;
      case 'li':
        return `- ${b.text}`;
      case 'ol':
        return `${++n}. ${b.text}`;
      case 'todo':
        return `- [${b.done ? 'x' : ' '}] ${b.text}`;
      case 'quote':
        return `> ${b.text.replace(/\n/g, '\n> ')}`;
      case 'code':
        return `\`\`\`\n${b.text}\n\`\`\``;
      case 'divider':
        return '---';
      default:
        return b.text;
    }
  });
  // List items sit together; everything else gets a blank line between.
  const list = (t?: BlockType) => t === 'li' || t === 'ol' || t === 'todo';
  const body = lines.reduce((out, line, i) => (i === 0 ? line : out + (list(p.blocks[i]!.type) && p.blocks[i - 1]!.type === p.blocks[i]!.type ? '\n' : '\n\n') + line), '');
  return `# ${docTitle(p)}\n\n${body}\n`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A printable page, for exporting to PDF. */
export function pageHtml(p: Page): string {
  const body: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  const close = () => {
    if (list) body.push(`</${list}>`);
    list = null;
  };
  for (const b of p.blocks) {
    const want = b.type === 'li' || b.type === 'todo' ? 'ul' : b.type === 'ol' ? 'ol' : null;
    if (want !== list) {
      close();
      if (want) body.push(`<${want}${b.type === 'todo' ? ' class="todo"' : ''}>`);
      list = want;
    }
    const t = esc(b.text).replace(/\n/g, '<br>');
    if (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') body.push(`<${b.type}>${t}</${b.type}>`);
    else if (b.type === 'li' || b.type === 'ol') body.push(`<li>${t}</li>`);
    else if (b.type === 'todo') body.push(`<li class="${b.done ? 'done' : ''}"><span class="box">${b.done ? '&#10003;' : ''}</span>${t}</li>`);
    else if (b.type === 'quote') body.push(`<blockquote>${t}</blockquote>`);
    else if (b.type === 'code') body.push(`<pre>${esc(b.text)}</pre>`);
    else if (b.type === 'divider') body.push('<hr>');
    else body.push(`<p>${t || '&nbsp;'}</p>`);
  }
  close();
  return `<!doctype html><meta charset="utf-8"><title>${esc(docTitle(p))}</title><style>
body{font:11pt/1.6 'Segoe UI',system-ui,sans-serif;color:#111110;max-width:680px;margin:0 auto}
h1.title{font:400 30pt/1.1 Georgia,serif;margin:0 0 18pt}
h1{font-size:20pt;margin:20pt 0 6pt}h2{font-size:15pt;margin:16pt 0 4pt}h3{font-size:12.5pt;margin:12pt 0 4pt}
p{margin:0 0 6pt}ul,ol{margin:0 0 8pt;padding-left:20pt}ul.todo{list-style:none;padding-left:0}
.box{display:inline-block;width:10pt;height:10pt;border:1px solid #888;border-radius:3px;margin-right:7pt;text-align:center;font-size:8pt;line-height:10pt}
li.done{color:#888;text-decoration:line-through}blockquote{border-left:3px solid #111110;margin:6pt 0;padding:2pt 12pt;color:#444}
pre{background:#f5f5f3;border-radius:6px;padding:10pt;font:9.5pt/1.5 Consolas,monospace;white-space:pre-wrap}hr{border:0;border-top:1px solid #ddd;margin:14pt 0}
</style><h1 class="title">${esc(docTitle(p))}</h1>${body.join('')}`;
}
