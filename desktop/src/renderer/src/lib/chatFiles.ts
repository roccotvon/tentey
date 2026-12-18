/**
 * Photos and PDFs in chats, the same as on the iPhone. A file goes into the private `chat-files`
 * bucket under the chat's own folder (`<team id>/<random>.<ext>`), where only the people in that
 * chat can read it, and the message lists it in `attachments`. Showing one asks for a signed link
 * that works for an hour.
 */
import { escapeHtml, pageHtml, type Page } from '@/lib/docs';
import { supabase } from '@/lib/supabase';
import type { Snapshot } from '@/lib/teams';

export type Attachment = {
  kind: 'image' | 'pdf';
  /** Where it is in the bucket: `<team id>/<random>.<ext>`. */
  path: string;
  name: string;
  mime: string;
  /** Bytes. */
  size: number;
  /** A photo's size in pixels, so the chat can lay it out before it loads. */
  width?: number;
  height?: number;
  /** A PDF's page count, when it could be read. */
  pages?: number;
  /** A picture of a PDF's first page (a JPEG in the same folder), for its card. */
  thumb?: string;
};

/** A file picked, pasted or dropped, ready to go with the next message. */
export type Pending = {
  id: string;
  kind: 'image' | 'pdf';
  name: string;
  mime: string;
  data: Blob;
  width?: number;
  height?: number;
  pages?: number;
  /** A local link for the tray's thumbnail. */
  preview?: string;
  /** A PDF's first page as a JPEG, being drawn while the message is written. */
  thumb?: Promise<Blob | null>;
};

export const BUCKET = 'chat-files';
/** The most files one message carries, and the biggest one. */
export const MAX_FILES = 10;
export const MAX_BYTES = 25 * 1024 * 1024;
/** Photos longer than this on their long side are made smaller before they're sent. */
const MAX_SIDE = 2560;

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/** "2.4 MB", "830 KB". */
export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** "12 pages · 2.4 MB". */
export const pdfLine = (a: { pages?: number; size: number }) => [a.pages ? `${a.pages} ${a.pages === 1 ? 'page' : 'pages'}` : null, fileSize(a.size)].filter(Boolean).join(' · ');

/** What a message's files are, in words, for previews and notifications: "Sent a photo", "Sent 2 PDFs". */
export function attachmentLine(list: Attachment[] | null | undefined): string {
  if (!list?.length) return '';
  const photos = list.filter((a) => a.kind === 'image').length;
  const pdfs = list.length - photos;
  if (!pdfs) return photos === 1 ? 'Sent a photo' : `Sent ${photos} photos`;
  if (!photos) return pdfs === 1 ? 'Sent a PDF' : `Sent ${pdfs} PDFs`;
  return `Sent ${list.length} files`;
}

const uid = () => crypto.randomUUID().replace(/-/g, '');

/** Starts drawing a PDF's first page; never fails (no picture is fine). */
function drawThumb(data: Uint8Array): Promise<Blob | null> {
  return window.tentey.files
    .thumb(data)
    .then((jpg) => (jpg?.byteLength ? new Blob([new Uint8Array(jpg)], { type: 'image/jpeg' }) : null))
    .catch(() => null);
}

/** Reads a photo's size, and makes a big one smaller (a JPEG, or a PNG for screenshots that stay small). */
async function preparePhoto(file: Blob, name: string): Promise<Pending> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`“${name}” isn’t a photo Tentey can show. Try a JPEG or PNG.`);
  }
  const { width, height } = bitmap;
  const long = Math.max(width, height);
  // A GIF keeps its frames; anything already small enough goes as it is.
  // (Only types the chat accepts go as they are; a BMP or AVIF becomes a JPEG.)
  if (file.type === 'image/gif' || (EXT[file.type] && long <= MAX_SIDE && file.size <= 3.5 * 1024 * 1024)) {
    bitmap.close();
    if (file.size > MAX_BYTES) throw new Error(`“${name}” is over ${fileSize(MAX_BYTES)}.`);
    return { id: uid(), kind: 'image', name, mime: file.type, data: file, width, height, preview: URL.createObjectURL(file) };
  }
  const scale = Math.min(1, MAX_SIDE / long);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Couldn’t read that photo.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  let out = file.type === 'image/png' ? await canvas.convertToBlob({ type: 'image/png' }) : null;
  if (!out || out.size > 6 * 1024 * 1024) out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
  const renamed = out.type === 'image/jpeg' ? name.replace(/\.(png|webp|heic|heif|bmp|tiff?)$/i, '.jpg') : name;
  return { id: uid(), kind: 'image', name: renamed, mime: out.type, data: out, width: w, height: h, preview: URL.createObjectURL(out) };
}

/** A picked, pasted or dropped file, made ready to send. Throws a message to show for one that can't go. */
export async function prepare(file: File): Promise<Pending> {
  const name = file.name?.trim() || (file.type === 'application/pdf' ? 'Document.pdf' : 'Photo.png');
  if (file.type === 'application/pdf' || /\.pdf$/i.test(name)) {
    if (file.size > MAX_BYTES) throw new Error(`“${name}” is over ${fileSize(MAX_BYTES)}.`);
    const data = new Uint8Array(await file.arrayBuffer());
    const pages = await window.tentey.files.pages(data).catch(() => null);
    if (pages === null && !new TextDecoder('latin1').decode(data.subarray(0, 1024)).includes('%PDF-')) throw new Error(`“${name}” isn’t a PDF.`);
    return { id: uid(), kind: 'pdf', name: /\.pdf$/i.test(name) ? name : `${name}.pdf`, mime: 'application/pdf', data: file, thumb: drawThumb(data), ...(pages ? { pages } : {}) };
  }
  if (/^image\//.test(file.type)) return preparePhoto(file, name);
  throw new Error(`“${name}” can’t be sent. Chats take photos and PDFs.`);
}

/** A PDF made on this computer (from a note or a doc), ready to send. */
export function pendingPdf(name: string, made: { data: Uint8Array; pages: number | null }): Pending {
  const bytes = new Uint8Array(made.data);
  return { id: uid(), kind: 'pdf', name: /\.pdf$/i.test(name) ? name : `${name}.pdf`, mime: 'application/pdf', data: new Blob([bytes], { type: 'application/pdf' }), thumb: drawThumb(bytes), ...(made.pages ? { pages: made.pages } : {}) };
}

/** Puts one file in the chat's folder and says how the message lists it. */
export async function upload(teamId: string, p: Pending): Promise<Attachment> {
  const ext = EXT[p.mime] ?? (p.kind === 'pdf' ? 'pdf' : 'jpg');
  const path = `${teamId}/${uid()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, p.data, { contentType: p.mime, upsert: false, cacheControl: '31536000' });
  if (error) {
    if (/bucket not found|not found/i.test(error.message)) throw new Error('Photos and PDFs aren’t switched on for chats yet.');
    if (/row-level security|unauthorized|403/i.test(error.message)) throw new Error('You can’t send files in this chat.');
    if (/size|too large|413/i.test(error.message)) throw new Error(`“${p.name}” is too big to send.`);
    throw new Error(`Couldn’t send “${p.name}”. Try again.`);
  }
  // A PDF's first page goes next to it; if that doesn't work the card shows a drawn page instead.
  let thumb: string | undefined;
  const jpg = p.kind === 'pdf' && p.thumb ? await p.thumb : null;
  if (jpg) {
    const at = `${teamId}/${uid()}.jpg`;
    const up = await supabase.storage.from(BUCKET).upload(at, jpg, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' });
    if (!up.error) thumb = at;
  }
  return {
    kind: p.kind,
    path,
    name: p.name.slice(0, 200),
    mime: p.mime,
    size: p.data.size,
    ...(p.width ? { width: p.width, height: p.height } : {}),
    ...(p.pages ? { pages: p.pages } : {}),
    ...(thumb ? { thumb } : {}),
  };
}

/** Takes files off the server, for a message you deleted (or one that never posted). */
export async function removeFiles(list: Attachment[] | null | undefined): Promise<void> {
  const paths = (list ?? []).flatMap((a) => (a.thumb ? [a.path, a.thumb] : [a.path]));
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
}

/* ---------- Showing them ---------- */

const links = new Map<string, { url: string; until: number }>();
const asking = new Map<string, Promise<string>>();

/** A link to one file that works for an hour, reused until shortly before it runs out. */
export function fileUrl(path: string): Promise<string> {
  const have = links.get(path);
  if (have && have.until > Date.now()) return Promise.resolve(have.url);
  const pending = asking.get(path);
  if (pending) return pending;
  const p = supabase.storage
    .from(BUCKET)
    .createSignedUrl(path, 3600)
    .then(({ data, error }) => {
      if (error || !data?.signedUrl) throw new Error('Couldn’t open that file.');
      links.set(path, { url: data.signedUrl, until: Date.now() + 50 * 60_000 });
      return data.signedUrl;
    })
    .finally(() => asking.delete(path));
  asking.set(path, p);
  return p;
}

/** The file itself, for opening a PDF or saving a copy. */
export async function fileBytes(path: string): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from(BUCKET).download(path);
  if (error || !data) throw new Error('Couldn’t download that file.');
  return new Uint8Array(await data.arrayBuffer());
}

/* ---------- Making PDFs ---------- */

/** A shared note as a page, so it prints the same way Docs pages do. */
export function noteHtml(note: Snapshot): string {
  const rich = (s: string) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  const blocks: Page['blocks'] = [];
  let n = 0;
  const id = () => `b${n++}`;
  const when = note.startedAt ? new Date(note.startedAt) : null;
  const meta = [when && !Number.isNaN(when.getTime()) ? when.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : null, note.people?.length ? note.people.join(', ') : null].filter(Boolean).join(' · ');
  if (meta) blocks.push({ id: id(), type: 'p', text: `<i>${escapeHtml(meta)}</i>` });
  if (note.summary?.trim()) blocks.push({ id: id(), type: 'quote', text: rich(note.summary.trim()) });
  for (const b of note.blocks ?? []) {
    if (!b.text?.trim()) continue;
    const type = b.type === 'h' || b.type === 'heading' ? 'h2' : b.type === 'li' ? 'li' : b.type === 'todo' ? 'todo' : 'p';
    blocks.push({ id: id(), type, text: rich(b.text.trim()), ...(b.type === 'todo' && b.done ? { done: true } : {}) });
  }
  return pageHtml({ id: note.id || 'note', kind: 'page', title: note.title || 'Untitled', updatedAt: Date.now(), blocks, rich: true });
}

/** A note made into a PDF, ready to send or save. */
export async function notePdf(note: Snapshot): Promise<Pending> {
  const title = note.title?.trim() || 'Untitled';
  const made = await window.tentey.files.makePdf(title, noteHtml(note));
  if (!made) throw new Error('Couldn’t make the PDF.');
  return pendingPdf(title, made);
}

/** Saves a PDF made on this computer wherever you choose. */
export async function savePending(p: Pending): Promise<boolean> {
  return window.tentey.files.save(p.name, new Uint8Array(await p.data.arrayBuffer()));
}
