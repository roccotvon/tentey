import { sheetExport } from '@/components/SheetEditor';
import { docTitle, migratePage, pageHtml, pageMarkdown, type Doc } from '@/lib/docs';

/** The files a doc can become, and what main needs to build each one. */

export type FileFormat = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'md';

export const FILE_LABEL: Record<FileFormat, string> = { pdf: 'PDF', docx: 'Word', xlsx: 'Excel', csv: 'CSV', md: 'Markdown' };
export const FILE_SAVED: Record<FileFormat, string> = { pdf: 'a PDF', docx: 'a Word document', xlsx: 'an Excel workbook', csv: 'CSV', md: 'Markdown' };

/** What each kind of doc can be saved as, the usual one first. */
export const formatsFor = (kind: Doc['kind']): FileFormat[] => (kind === 'sheet' ? ['xlsx', 'csv'] : ['pdf', 'docx', 'md']);

/** The format someone asked for in words ("as a PDF", "in Word", "a spreadsheet"), if it fits the doc. */
export function askedFormat(text: string, kind: Doc['kind']): FileFormat | null {
  const t = text.toLowerCase();
  const want: FileFormat | null = /\bpdfs?\b/.test(t) ? 'pdf' : /\b(word|docx)\b/.test(t) ? 'docx' : /\b(excel|xlsx|spreadsheet|workbook)\b/.test(t) ? 'xlsx' : /\bcsv\b/.test(t) ? 'csv' : /\bmarkdown\b/.test(t) ? 'md' : null;
  return want && formatsFor(kind).includes(want) ? want : null;
}

export function payloadFor(doc: Doc, format: FileFormat): unknown {
  if (doc.kind === 'sheet') {
    const x = sheetExport(doc);
    return format === 'xlsx' ? x.xlsx : x.csv;
  }
  return format === 'md' ? pageMarkdown(doc) : format === 'docx' ? migratePage(doc) : pageHtml(doc);
}

/** A doc as something main can turn into a file (to save or to attach). */
export const fileOf = (doc: Doc, format: FileFormat) => ({ format, name: docTitle(doc), payload: payloadFor(doc, format) });

/** A doc as a note card for a team chat (the phone opens it like a shared note): a page keeps its headings, lists and to-dos; a sheet sends its rows. */
export function docSnapshot(doc: Doc): import('@/lib/teams').Snapshot {
  const text = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  let blocks: { type: string; text: string; done?: boolean }[] = [];
  if (doc.kind === 'sheet') {
    const csv = String(sheetExport(doc).csv ?? '');
    blocks = csv
      .split(/\r?\n/)
      .filter((l) => l.replace(/,/g, '').trim())
      .slice(0, 200)
      .map((l) => ({ type: 'p', text: l.split(',').map((c) => c.replace(/^"|"$/g, '').trim()).filter(Boolean).join('  ·  ') }));
  } else {
    for (const b of doc.blocks) {
      if (b.type === 'divider' || b.type === 'image' || b.type === 'table') continue;
      const t = text(b.text);
      if (!t) continue;
      const type = /^h[123]$/.test(b.type) ? 'h' : b.type === 'li' || b.type === 'ol' ? 'li' : b.type === 'todo' ? 'todo' : 'p';
      blocks.push({ type, text: t, ...(b.type === 'todo' && b.done ? { done: true } : {}) });
    }
  }
  const first = blocks.find((b) => b.type === 'p')?.text ?? '';
  return { id: `doc-${doc.id}`, title: docTitle(doc), summary: first.slice(0, 280), kind: 'other', startedAt: doc.updatedAt, blocks };
}
