/**
 * Photos and PDFs in team chats, as the server sees them. Files live in the private `chat-files`
 * storage bucket, one folder per chat (`<team id>/<random>.<ext>`); the server reads and writes
 * them with the service role, only for the chat an agent was called into.
 *
 * - `attachmentLine`: "Sent a photo", for pushes and transcripts.
 * - `fileBlocks`: the photos and PDFs an agent should look at, as Claude content blocks.
 * - `docPdf` + `uploadChatFile`: a doc an agent wrote, as a PDF posted into the chat.
 *
 * Server env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { randomBytes } from 'node:crypto';

import type Anthropic from '@anthropic-ai/sdk';

import { env } from './http.js';

export type Attachment = {
  kind: 'image' | 'pdf';
  path: string;
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  pages?: number;
  thumb?: string;
};

export const BUCKET = 'chat-files';
const PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9_-]{8,64}\.(jpg|png|gif|webp|pdf)$/;

/** What a message's files are, in words: "Sent a photo", "Sent 2 PDFs". */
export function attachmentLine(list: Attachment[] | null | undefined): string {
  if (!Array.isArray(list) || !list.length) return '';
  const photos = list.filter((a) => a?.kind === 'image').length;
  const pdfs = list.length - photos;
  if (!pdfs) return photos === 1 ? 'Sent a photo' : `Sent ${photos} photos`;
  if (!photos) return pdfs === 1 ? 'Sent a PDF' : `Sent ${pdfs} PDFs`;
  return `Sent ${list.length} files`;
}

/** One line per file, for the transcript an agent reads. */
export function attachmentText(list: Attachment[] | null | undefined): string {
  if (!Array.isArray(list)) return '';
  return list
    .filter((a) => a && typeof a.name === 'string')
    .map((a) => (a.kind === 'pdf' ? `[PDF: ${a.name}${a.pages ? `, ${a.pages} pages` : ''}]` : `[Photo: ${a.name}]`))
    .join('\n');
}

const storage = (path: string) => `${(env('SUPABASE_URL') ?? '').replace(/\/$/, '')}/storage/v1/object/${BUCKET}/${path}`;
const auth = () => {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  return { apikey: key, Authorization: `Bearer ${key}` };
};

/** A file from a chat's folder, or null when it's gone, too big, or not in that chat. */
async function download(teamId: string, path: string, maxBytes: number): Promise<Buffer | null> {
  if (!PATH.test(path) || !path.startsWith(`${teamId}/`)) return null;
  try {
    const res = await fetch(storage(path), { headers: auth(), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const size = Number(res.headers.get('content-length') ?? 0);
    if (size > maxBytes) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.byteLength > maxBytes ? null : buf;
  } catch {
    return null;
  }
}

/** Puts a file in a chat's folder (as the server: the agent's own upload) and returns its path. */
export async function uploadChatFile(teamId: string, data: Uint8Array, mime: string, ext: string): Promise<string> {
  const path = `${teamId}/${randomBytes(16).toString('hex')}.${ext}`;
  const res = await fetch(storage(path), {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': mime, 'x-upsert': 'false', 'cache-control': 'max-age=31536000' },
    body: Buffer.from(data),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`storage ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return path;
}

/** Takes files back off (a message that never posted). */
export async function removeChatFiles(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const base = (env('SUPABASE_URL') ?? '').replace(/\/$/, '');
  await fetch(`${base}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: { ...auth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefixes: paths }),
    signal: AbortSignal.timeout(8_000),
  }).catch(() => {});
}

type WithFiles = { id: string; created_at: string; attachments?: Attachment[] | null };

type ImageType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

/** What a photo really is, from its first bytes (a message's own mime isn't checked anywhere). */
function sniff(b: Buffer): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

// Claude's limits, with room: a photo's base64 must stay under 5 MB, a request under 32 MB, and a
// PDF's pages count against the request's page limit.
const MAX_PHOTO = 3_700_000;
const MAX_PDF = 12 * 1024 * 1024;
const MAX_PAGES = 100;
const MAX_TOTAL = 20 * 1024 * 1024;

/**
 * The photos and PDFs an agent looks at: those on the message that called it first, then the
 * newest ones before it, up to 4 photos and 2 PDFs (about 24 MB in all, the request's limit).
 * Each comes with a line saying which file it is.
 */
export async function fileBlocks(teamId: string, rows: WithFiles[], callerId: string): Promise<Anthropic.Beta.BetaContentBlockParam[]> {
  const upTo = rows.findIndex((r) => r.id === callerId);
  const seen = (upTo >= 0 ? rows.slice(0, upTo + 1) : rows).slice(-12).reverse();
  const picked: { a: Attachment; at: string }[] = [];
  let photos = 0;
  let pdfs = 0;
  for (const r of seen) {
    for (const a of Array.isArray(r.attachments) ? r.attachments : []) {
      // Only this chat's own files (a path from elsewhere never takes a place).
      if (!a || typeof a.path !== 'string' || !PATH.test(a.path) || !a.path.startsWith(`${teamId}/`)) continue;
      if (a.kind === 'image' && photos < 4 && !(a.size > MAX_PHOTO)) {
        photos++;
        picked.push({ a, at: r.created_at });
      } else if (a.kind === 'pdf' && pdfs < 2 && !(a.size > MAX_PDF) && !((a.pages ?? 0) > MAX_PAGES)) {
        pdfs++;
        picked.push({ a, at: r.created_at });
      }
    }
  }
  let budget = MAX_TOTAL;
  let pages = 0;
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  const got = await Promise.all(picked.map(({ a }) => download(teamId, a.path, a.kind === 'image' ? MAX_PHOTO : MAX_PDF)));
  picked.forEach(({ a, at }, i) => {
    const data = got[i];
    if (!data || data.byteLength > budget) return;
    const type = a.kind === 'image' ? sniff(data) : null;
    if (a.kind === 'image' && !type) return;
    if (a.kind === 'pdf' && (data.subarray(0, 5).toString('latin1') !== '%PDF-' || pages + (a.pages ?? 30) > MAX_PAGES)) return;
    if (a.kind === 'pdf') pages += a.pages ?? 30;
    budget -= data.byteLength;
    const label = `${a.kind === 'pdf' ? 'PDF' : 'Photo'} sent in the chat at ${at.slice(0, 16).replace('T', ' ')}: ${a.name.replace(/[\r\n]/g, ' ').slice(0, 200)}`;
    blocks.push({ type: 'text', text: label });
    if (a.kind === 'image') {
      blocks.push({ type: 'image', source: { type: 'base64', media_type: type!, data: data.toString('base64') } });
    } else {
      blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: data.toString('base64') }, title: a.name.slice(0, 200) });
    }
  });
  // Cached, so a second draft (after a web search, or the next skill in a handoff) doesn't pay for the files again.
  const last = blocks[blocks.length - 1];
  if (last && (last.type === 'image' || last.type === 'document')) last.cache_control = { type: 'ephemeral' };
  return blocks;
}

/* ---------- A doc as a PDF ---------- */

// Helvetica's character widths (thousandths of the font size) for codes 32-126.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722,
  722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556,
  222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

// Characters outside ASCII that the standard fonts' WinAnsi encoding has.
const WIN: Record<string, number> = { '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '…': 0x85, '€': 0x80, '™': 0x99 };

/** Text as WinAnsi bytes (as a latin1 string); characters the font doesn't have become "?". */
function winAnsi(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFC')) {
    const c = ch.codePointAt(0)!;
    if (WIN[ch]) out += String.fromCharCode(WIN[ch]);
    else if (c >= 32 && c <= 126) out += ch;
    else if (c >= 160 && c <= 255) out += ch;
    else if (ch === '\t') out += ' ';
    else out += '?';
  }
  return out;
}

// Widths of the WinAnsi characters above 126 that docs use (quotes, dashes, bullet, ellipsis).
const WIDE: Record<number, number> = { 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0x85: 1000, 0xb7: 278, 0xa0: 278 };

const width = (s: string, size: number, bold: boolean) => {
  let w = 0;
  for (const ch of winAnsi(s)) {
    const c = ch.charCodeAt(0);
    w += c >= 32 && c <= 126 ? HELVETICA[c - 32]! : (WIDE[c] ?? 556);
  }
  return (w / 1000) * size * (bold ? 1.06 : 1);
};

/** Splits text into lines that fit `max` points. */
function wrap(text: string, size: number, bold: boolean, max: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (width(next, size, bold) <= max || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
      // A single word wider than the line is cut.
      while (width(line, size, bold) > max && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && width(line.slice(0, cut), size, bold) > max) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line);
  }
  return lines;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

export type DocBlock = { type: 'h' | 'p' | 'li' | 'todo'; text: string };

/**
 * A doc an agent wrote (a briefing, an agenda, a plan) as a Letter-size PDF in the same black and
 * white as the apps: a Tentey rule at the top, a large title, the summary on a grey panel, then
 * headings, paragraphs, bullets and empty checkboxes. Bold is kept where the text has **bold**.
 * No dependencies: the PDF is written by hand with the standard Helvetica fonts.
 */
export function docPdf(doc: { title: string; summary?: string; meta?: string; label?: string; blocks: DocBlock[] }): { data: Uint8Array; pages: number } {
  const W = 612;
  const H = 792;
  const M = 60;
  const inner = W - 2 * M;
  const pages: string[][] = [[]];
  let y = H - M;
  const ops = () => pages[pages.length - 1]!;
  const newPage = () => {
    pages.push([]);
    y = H - M;
  };
  const room = (h: number) => {
    if (y - h < M) newPage();
  };
  const text = (s: string, x: number, size: number, bold: boolean, grey = 0) =>
    ops().push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${grey} g ${x.toFixed(1)} ${y.toFixed(1)} Td (${esc(winAnsi(s))}) Tj ET`);
  /** A run of text with **bold** parts, wrapped; draws it and moves down. */
  const rich = (s: string, x: number, size: number, max: number, lead: number, grey = 0) => {
    const clean = s.replace(/\*\*/g, '');
    const boldWords = new Set<string>();
    for (const m of s.matchAll(/\*\*(.+?)\*\*/g)) for (const w of m[1]!.split(/\s+/)) boldWords.add(w);
    for (const line of wrap(clean, size, false, max)) {
      room(lead);
      let cx = x;
      for (const word of line.split(' ')) {
        const bold = boldWords.has(word);
        text(word, cx, size, bold, grey);
        cx += width(`${word} `, size, bold);
      }
      y -= lead;
    }
  };

  // The rule at the top: TENTEY on the left, what it is on the right.
  text('TENTEY', M, 8.5, true);
  const label = (doc.label ?? 'Brief').toUpperCase();
  text(label, W - M - width(label, 8.5, false), 8.5, false, 0.4);
  y -= 10;
  ops().push(`0 g ${M} ${y.toFixed(1)} ${inner} 1.2 re f`);
  y -= 34;
  for (const line of wrap(doc.title.trim() || 'Untitled', 24, true, inner)) {
    room(30);
    text(line, M, 24, true);
    y -= 29;
  }
  if (doc.meta?.trim()) {
    y += 6;
    rich(doc.meta.trim(), M, 10, inner, 15, 0.4);
  }
  y -= 8;
  if (doc.summary?.trim()) {
    const lines = wrap(doc.summary.trim().replace(/\*\*/g, ''), 11.5, false, inner - 28);
    const h = lines.length * 16 + 20;
    room(h);
    ops().push(`0.953 g ${M} ${(y - h + 12).toFixed(1)} ${inner} ${h} re f`);
    y -= 8;
    rich(doc.summary.trim(), M + 14, 11.5, inner - 28, 16);
    y -= 18;
  }
  for (const b of doc.blocks) {
    const t = b.text.trim();
    if (!t) continue;
    if (b.type === 'h') {
      room(40);
      y -= 12;
      for (const line of wrap(t.replace(/\*\*/g, ''), 13.5, true, inner)) {
        room(18);
        text(line, M, 13.5, true);
        y -= 18;
      }
      y -= 2;
    } else if (b.type === 'li') {
      room(15);
      ops().push(`0 g ${M + 3} ${(y + 3).toFixed(1)} 3 3 re f`);
      rich(t, M + 16, 10.5, inner - 16, 15);
      y -= 3;
    } else if (b.type === 'todo') {
      room(15);
      ops().push(`0 G 1.1 w ${M + 0.5} ${(y - 1.5).toFixed(1)} 9 9 re S`);
      rich(t, M + 18, 10.5, inner - 18, 15);
      y -= 4;
    } else {
      rich(t, M, 10.5, inner, 15);
      y -= 6;
    }
  }

  // The file: catalog, page tree, two fonts, then each page with its contents.
  const objects: string[] = [];
  // An object's number is its place in the list, from 1.
  const add = (s: string) => objects.push(s);
  const catalog = add('');
  const tree = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  pages.forEach((p, i) => {
    const footer = `BT /F1 8 Tf 0.6 g ${M} ${M - 28} Td (${esc(winAnsi(`${doc.title.trim().slice(0, 80)}  ·  ${i + 1} of ${pages.length}`))}) Tj ET`;
    const stream = [...p, footer].join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info << /Producer (Tentey) /Title (${esc(winAnsi(doc.title.trim().slice(0, 120)))}) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  return { data: new Uint8Array(Buffer.from(out, 'latin1')), pages: pages.length };
}

/** A file name for a doc's PDF: its title, without characters file systems refuse. */
export function pdfName(title: string): string {
  return `${title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Brief'}.pdf`;
}
