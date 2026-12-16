import { inlineText, markdownBlocks, newBlock, newPage, newSheet, pageMarkdown, type Block, type Doc, type Page, type Sheet } from '@/lib/docs';
import { cellRef, colName, parseRef, shiftFormula } from '@/lib/formula';
import { entered } from '@/lib/sheetFormat';

/**
 * Asking Tentey for documents: the request that makes it write pages and sheets instead of a text
 * reply, and reading what comes back into blocks and cells.
 */

export type Drafted = { kind: 'page'; title: string; forWho: string; body: string } | { kind: 'sheet'; title: string; forWho: string; rows: string[][] };

/** The question sent to Ask. Kept under the server's 4,000 characters. */
export function docQuestion(task: string, open: Doc | null): string {
  const where = open ? (open.kind === 'sheet' ? 'They have a sheet open (its cells are in their facts).' : 'They have a page open (its text is in their facts).') : 'No doc is open.';
  return `[Tentey Docs] ${task.trim().slice(0, 2_400)}

${where}
Write this as documents for Tentey Docs, not as a text message. The usual brevity rules don't apply: write each document in full, as long as it needs to be useful, with headings and lists. Use their notes, calendar and facts where they help. General knowledge (a company, a market, a method) is fine. If something specific to them is missing, write [to confirm] there instead of inventing it.

Reply only with documents, each starting on its own line like this:
=== DOC: <title>
FOR: <who it's for, a name or email, or blank>
<the document in Markdown: # and ## headings, - bullets, 1. steps, - [ ] to-dos, > quotes, **bold**>

For numbers, trackers or comparisons, a spreadsheet instead:
=== SHEET: <title>
FOR: <who, or blank>
<one Markdown table. Its header row is row 1 and its first column is A; formulas start with = and use those addresses, like =SUM(B2:B6)>

Tentey Docs turns your documents into PDF, Word or Excel files and can email them, so never say you can't make a file or send it: just write the documents.\n\nWhen the task splits work between people, write one DOC per person that stands on its own: what they own and why it matters, the questions to answer, where to start looking, what to hand back, and by when.`.slice(0, 3_900);
}

/** The open doc as facts for Ask (each fact is at most 1,000 characters). */
export function docFacts(open: Doc | null): string[] {
  if (!open) return [];
  const text = open.kind === 'page' ? pageMarkdown(open) : sheetPlain(open);
  const out = [`The doc open in Tentey Docs is a ${open.kind} called "${open.title.trim() || 'Untitled'}".`];
  const body = text.slice(0, 14_000);
  for (let i = 0; i < body.length && out.length < 16; i += 940) out.push(`Open ${open.kind}, part ${out.length}: ${body.slice(i, i + 940)}`);
  return out;
}

function sheetPlain(s: Sheet): string {
  let mr = -1;
  let mc = -1;
  for (const k of Object.keys(s.cells)) {
    const p = parseRef(k);
    if (p && s.cells[k]?.v) {
      mr = Math.max(mr, p.r);
      mc = Math.max(mc, p.c);
    }
  }
  const lines: string[] = [];
  for (let r = 0; r <= Math.min(mr, 200); r++) {
    const row: string[] = [];
    for (let c = 0; c <= Math.min(mc, 30); c++) row.push(s.cells[cellRef(r, c)]?.v ?? '');
    if (row.some(Boolean)) lines.push(`${r + 1}: ${row.map((v, c) => (v ? `${colName(c)}=${v}` : '')).filter(Boolean).join('; ')}`);
  }
  return lines.join('\n');
}

/** Reads Tentey's reply: the documents it wrote. A reply without markers is one page. */
export function parseDrafts(answer: string): Drafted[] {
  const text = answer.replace(/\r\n/g, '\n').trim();
  if (!text) return [];
  const parts = text.split(/^\s*={3,}\s*(DOC|SHEET)\s*:\s*/im);
  const out: Drafted[] = [];
  if (parts.length === 1) return [{ kind: 'page', title: firstHeading(text) ?? 'From Tentey', forWho: '', body: text }];
  const lead = parts[0]!.trim();
  // A line of preamble ("Here are the briefings.") isn't a document; a real section before the first marker is.
  if (lead && (firstHeading(lead) || lead.split(/\s+/).length > 60)) out.push({ kind: 'page', title: firstHeading(lead) ?? 'From Tentey', forWho: '', body: lead });
  for (let i = 1; i < parts.length; i += 2) {
    const kind = parts[i]!.toUpperCase() === 'SHEET' ? 'sheet' : 'page';
    const chunk = parts[i + 1] ?? '';
    const nl = chunk.indexOf('\n');
    const title = (nl < 0 ? chunk : chunk.slice(0, nl)).replace(/[*#=]/g, '').trim() || 'Untitled';
    let body = nl < 0 ? '' : chunk.slice(nl + 1);
    let forWho = '';
    const m = /^\s*FOR\s*:[ \t]*(.*)\n?/i.exec(body);
    if (m) {
      forWho = m[1]!.replace(/[*_]/g, '').trim();
      if (/^(blank|none|n\/a|-|everyone)?$/i.test(forWho)) forWho = '';
      body = body.slice(m[0].length);
    }
    body = body.trim();
    // The title is the doc's name already; a heading repeating it at the top goes.
    const top = /^#{1,3}\s+(.+)\n?/.exec(body);
    if (top && top[1]!.replace(/\*\*/g, '').trim().toLowerCase() === title.toLowerCase()) body = body.slice(top[0].length).trim();
    if (kind === 'sheet') {
      const rows = tableRows(body);
      if (rows.length) out.push({ kind, title, forWho, rows });
      else if (body) out.push({ kind: 'page', title, forWho, body });
    } else out.push({ kind, title, forWho, body });
  }
  return out;
}
const firstHeading = (md: string) => /^#{1,3}\s+(.+)$/m.exec(md)?.[1]?.replace(/\*\*/g, '').trim();

/** The rows of the first Markdown table in `md` (or tab-separated lines). */
export function tableRows(md: string): string[][] {
  const lines = md.split('\n').map((l) => l.trim());
  const pipe = lines.filter((l) => l.startsWith('|'));
  if (pipe.length) {
    return pipe
      .filter((l) => !/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l))
      .map((l) =>
        l
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split(/(?<!\\)\|/)
          .map((c) => c.trim().replace(/\\\|/g, '|').replace(/^\*\*(.*)\*\*$/, '$1')),
      );
  }
  const tabs = lines.filter((l) => l.includes('\t'));
  return tabs.map((l) => l.split('\t').map((c) => c.trim()));
}

/** Markdown into blocks for a rich page. */
export const mdToBlocks = (md: string): Block[] => {
  // Blank lines in Markdown only separate things; they aren't empty paragraphs.
  const out = markdownBlocks(md.trim()).filter((b) => !(b.type === 'p' && !inlineText(b.text).trim()));
  return out.length ? out : [newBlock()];
};

/** A drafted page as a new page in Docs. */
export function draftPage(d: Extract<Drafted, { kind: 'page' }>): Page {
  const p = newPage();
  p.title = d.title;
  p.rich = true;
  let blocks = mdToBlocks(d.body);
  // The title is already the page's title; don't repeat it as the first heading.
  const first = blocks[0];
  if (first && first.type === 'h1' && inlineText(first.text).trim().toLowerCase() === d.title.trim().toLowerCase()) blocks = blocks.slice(1);
  p.blocks = blocks.length ? blocks : [newBlock()];
  return p;
}

/** Writes a table into `sheet` with its top-left at (r, c); formulas move with it. */
export function placeTable(sheet: Sheet, rows: string[][], at: { r: number; c: number }): Sheet {
  const cells = { ...sheet.cells };
  rows.forEach((row, i) =>
    row.forEach((v, j) => {
      const text = v.startsWith('=') ? shiftFormula(v, at.r, at.c) : v;
      const k = cellRef(at.r + i, at.c + j);
      const cell = entered(cells[k], text);
      if (cell) cells[k] = i === 0 ? { ...cell, b: true } : cell;
      else delete cells[k];
    }),
  );
  const widths = { ...sheet.widths };
  rows[0]?.forEach((_, j) => {
    const longest = Math.max(...rows.map((r) => (r[j] ?? '').length));
    const c = at.c + j;
    if (widths[c] === undefined) widths[c] = Math.max(80, Math.min(320, longest * 7.5 + 24));
  });
  return { ...sheet, cells, widths, freeze: at.r === 0 && at.c === 0 && !Object.keys(sheet.cells).length ? 1 : sheet.freeze, rows: Math.max(sheet.rows, at.r + rows.length + 50), updatedAt: Date.now() };
}

/** Where a new table goes in a sheet: A1 if it's empty, otherwise two rows under what's there. */
export function tableSpot(sheet: Sheet): { r: number; c: number } {
  let mr = -1;
  for (const k of Object.keys(sheet.cells)) {
    const p = parseRef(k);
    if (p && sheet.cells[k]?.v) mr = Math.max(mr, p.r);
  }
  return { r: mr < 0 ? 0 : mr + 2, c: 0 };
}

/** A drafted table as a new sheet. */
export function draftSheet(d: Extract<Drafted, { kind: 'sheet' }>): Sheet {
  const s = newSheet();
  s.title = d.title;
  return placeTable(s, d.rows, { r: 0, c: 0 });
}

/** The text a drafted doc sends as: an email body or a Tentey message. */
export function draftText(d: Drafted): string {
  if (d.kind === 'page')
    return d.body
      .split('\n')
      .map((l) =>
        l
          .replace(/^(\s*)[-*+] \[[ xX]\] /, '$1- ')
          .replace(/^#{1,6}\s+(.*)$/, '\n$1')
          .replace(/^>\s?/, '')
          .replace(/^(-{3,}|\*{3,}|_{3,})$/, '')
          .replace(/\*\*([^*]+)\*\*/g, '$1')
          .replace(/__([^_]+)__/g, '$1')
          .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1$2')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)'),
      )
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  return d.rows.map((r) => r.join('\t')).join('\n');
}
