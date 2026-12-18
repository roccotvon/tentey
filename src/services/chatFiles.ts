import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as WebBrowser from 'expo-web-browser';

import { supabase } from './auth';
import type { SharedNote } from './social';

/**
 * Photos and PDFs in team chats and direct messages, the same as on the desktop app. A file goes
 * into the private `chat-files` bucket under the chat's own folder (`<team id>/<random>.<ext>`),
 * where only the people in that chat can read it, and the message lists it in `attachments`.
 * Showing one asks for a signed link that works for an hour.
 */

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

/** A file picked or made on this phone, waiting to go with the next message. */
export type Pending = {
  id: string;
  kind: 'image' | 'pdf';
  name: string;
  mime: string;
  /** A file on this phone. */
  uri: string;
  size: number;
  width?: number;
  height?: number;
  pages?: number;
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
export const pdfLine = (a: { pages?: number; size: number }) =>
  [a.pages ? `${a.pages} ${a.pages === 1 ? 'page' : 'pages'}` : null, fileSize(a.size)].filter(Boolean).join(' · ');

/** What a message's files are, in words, for previews and notifications: "Sent a photo", "Sent 2 PDFs". */
export function attachmentLine(list: Attachment[] | null | undefined): string {
  if (!list?.length) return '';
  const photos = list.filter((a) => a.kind === 'image').length;
  const pdfs = list.length - photos;
  if (!pdfs) return photos === 1 ? 'Sent a photo' : `Sent ${photos} photos`;
  if (!photos) return pdfs === 1 ? 'Sent a PDF' : `Sent ${pdfs} PDFs`;
  return `Sent ${list.length} files`;
}

const uid = () => Crypto.randomUUID().replace(/-/g, '');

/** A name that's safe as a file on the phone: no folders, no odd characters. */
const safeName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'File';

/* ---------- Picking ---------- */

/** Makes a picked photo ready: big ones are made smaller, and anything that isn't a JPEG, PNG, GIF or WebP (HEIC) becomes a JPEG. */
async function preparePhoto(asset: ImagePicker.ImagePickerAsset): Promise<Pending> {
  const mime = asset.mimeType ?? (/\.png$/i.test(asset.uri) ? 'image/png' : 'image/jpeg');
  const long = Math.max(asset.width, asset.height);
  const size = asset.fileSize ?? new File(asset.uri).size;
  const base = (asset.fileName ?? 'Photo').replace(/\.[a-z0-9]+$/i, '');
  const keep = mime === 'image/gif' || (EXT[mime] && long <= MAX_SIDE && size <= 4 * 1024 * 1024);
  if (keep) {
    if (size > MAX_BYTES) throw new Error(`“${asset.fileName ?? 'That photo'}” is over ${fileSize(MAX_BYTES)}.`);
    return { id: uid(), kind: 'image', name: `${base}.${EXT[mime]}`, mime, uri: asset.uri, size, width: asset.width, height: asset.height };
  }
  const scale = long > MAX_SIDE ? MAX_SIDE / long : 1;
  let edit = ImageManipulator.manipulate(asset.uri);
  if (scale < 1) edit = edit.resize(asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  const image = await edit.renderAsync();
  const out = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.86 });
  return { id: uid(), kind: 'image', name: `${base}.jpg`, mime: 'image/jpeg', uri: out.uri, size: new File(out.uri).size, width: out.width, height: out.height };
}

/** Photos from the library (up to `room` of them). Empty if they cancel. */
export async function pickPhotos(room: number): Promise<Pending[]> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: room > 1, selectionLimit: Math.max(1, room), quality: 1 });
  if (res.canceled) return [];
  return Promise.all(res.assets.slice(0, room).map(preparePhoto));
}

/** A photo taken now. Null if they cancel; throws when the camera isn't allowed. */
export async function takePhoto(): Promise<Pending | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) throw new Error('Tentey can’t use the camera. Allow it in Settings, under Tentey.');
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  const asset = res.canceled ? null : res.assets[0];
  return asset ? preparePhoto(asset) : null;
}

/** Latin-1 text of some bytes, in pieces so a big file doesn't overflow the call stack. */
function latin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

/**
 * How many pages a PDF has, when the file says so in plain text, or null. (PDFs that keep their
 * page list compressed don't say; the desktop app reads those.)
 */
export function pdfPages(bytes: Uint8Array): number | null {
  if (!latin1(bytes.subarray(0, 1024)).includes('%PDF-')) return null;
  if (bytes.length > 12 * 1024 * 1024) return null;
  const text = latin1(bytes);
  let most = 0;
  for (const m of text.matchAll(/<<(?:(?!<<|>>)[\s\S])*?\/Type\s*\/Pages\b(?:(?!<<|>>)[\s\S])*?>>/g)) {
    const count = /\/Count\s+(\d+)/.exec(m[0]);
    if (count) most = Math.max(most, Number(count[1]));
  }
  if (most) return most;
  const leaves = [...text.matchAll(/\/Type\s*\/Page(?![a-zA-Z])/g)].length;
  return leaves || null;
}

/** PDFs from Files (up to `room`). Empty if they cancel; throws for one that's too big or isn't a PDF. */
export async function pickPdfs(room: number): Promise<Pending[]> {
  const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', multiple: room > 1, copyToCacheDirectory: true });
  if (res.canceled) return [];
  const out: Pending[] = [];
  for (const a of res.assets.slice(0, room)) {
    const name = /\.pdf$/i.test(a.name) ? a.name : `${a.name || 'Document'}.pdf`;
    const file = new File(a.uri);
    const size = a.size ?? file.size;
    if (size > MAX_BYTES) throw new Error(`“${name}” is over ${fileSize(MAX_BYTES)}.`);
    const bytes = await file.bytes();
    if (!latin1(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error(`“${name}” isn’t a PDF.`);
    const pages = pdfPages(bytes);
    out.push({ id: uid(), kind: 'pdf', name, mime: 'application/pdf', uri: a.uri, size, ...(pages ? { pages } : {}) });
  }
  return out;
}

/* ---------- Sending ---------- */

/** Puts one file in the chat's folder and says how the message lists it. */
export async function upload(teamId: string, p: Pending): Promise<Attachment> {
  const ext = EXT[p.mime] ?? (p.kind === 'pdf' ? 'pdf' : 'jpg');
  const path = `${teamId}/${uid()}.${ext}`;
  const data = await new File(p.uri).arrayBuffer();
  const { error } = await supabase.storage.from(BUCKET).upload(path, data, { contentType: p.mime, upsert: false, cacheControl: '31536000' });
  if (error) {
    if (/bucket not found|not found/i.test(error.message)) throw new Error('Photos and PDFs aren’t switched on for chats yet.');
    if (/row-level security|unauthorized|403/i.test(error.message)) throw new Error('You can’t send files in this chat.');
    if (/size|too large|413/i.test(error.message)) throw new Error(`“${p.name}” is too big to send.`);
    throw new Error(`Couldn’t send “${p.name}”. Try again.`);
  }
  return {
    kind: p.kind,
    path,
    name: p.name.slice(0, 200),
    mime: p.mime,
    size: data.byteLength,
    ...(p.width ? { width: Math.round(p.width), height: Math.round(p.height ?? 0) } : {}),
    ...(p.pages ? { pages: p.pages } : {}),
  };
}

/** Uploads every waiting file in order; if one fails, the ones already up are taken back down. */
export async function uploadAll(teamId: string, list: Pending[]): Promise<Attachment[]> {
  const done: Attachment[] = [];
  try {
    for (const p of list) done.push(await upload(teamId, p));
    return done;
  } catch (e) {
    void removeFiles(done).catch(() => {});
    throw e;
  }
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

/** Opens a PDF someone sent in the reader that slides up over the app. */
export async function openPdf(a: Attachment): Promise<void> {
  await WebBrowser.openBrowserAsync(await fileUrl(a.path), { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET, dismissButtonStyle: 'done' });
}

/** A copy of a file on this phone, under its own name, for the share sheet. */
async function localCopy(a: Attachment): Promise<File> {
  const dest = new File(Paths.cache, `${safeName(a.name.replace(/\.[a-z0-9]+$/i, ''))}.${EXT[a.mime] ?? 'pdf'}`);
  if (dest.exists) dest.delete();
  return File.downloadFileAsync(await fileUrl(a.path), dest);
}

/** The share sheet for a file from a chat: save it to Files or Photos, or send it on. */
export async function shareFile(a: Attachment): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this phone.');
  const file = await localCopy(a);
  await Sharing.shareAsync(file.uri, { mimeType: a.mime, UTI: a.kind === 'pdf' ? 'com.adobe.pdf' : a.mime === 'image/png' ? 'public.png' : 'public.jpeg' });
}

/* ---------- Making PDFs ---------- */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** **bold** in a note's text, kept bold; everything else escaped. */
const rich = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

/** A shared note as a printable page: black on white, the title large, the summary set apart. */
export function noteHtml(note: SharedNote): string {
  const when = note.startedAt ? new Date(note.startedAt) : null;
  const meta = [
    when && !Number.isNaN(when.getTime()) ? when.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : null,
    note.people?.length ? note.people.join(', ') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const body: string[] = [];
  let list: 'ul' | 'todo' | null = null;
  const close = () => {
    if (list) body.push('</ul>');
    list = null;
  };
  for (const b of note.blocks ?? []) {
    const t = b.text?.trim();
    if (!t) continue;
    if (b.type === 'li' || b.type === 'todo') {
      const want = b.type === 'li' ? 'ul' : 'todo';
      if (list !== want) {
        close();
        body.push(want === 'ul' ? '<ul>' : '<ul class="todo">');
        list = want;
      }
      body.push(b.type === 'todo' ? `<li class="${b.done ? 'done' : ''}"><span class="box">${b.done ? '&#10003;' : ''}</span>${rich(t)}</li>` : `<li>${rich(t)}</li>`);
      continue;
    }
    close();
    body.push(b.type === 'h' ? `<h2>${rich(t)}</h2>` : `<p>${rich(t)}</p>`);
  }
  close();
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(note.title || 'Untitled')}</title><style>
  @page { margin: 54px 60px; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #111110; font-size: 12.5px; line-height: 1.6; }
  .mark { display: flex; align-items: center; justify-content: space-between; padding-bottom: 14px; margin-bottom: 26px; border-bottom: 1.5px solid #111110; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; color: #62625d; }
  .mark b { color: #111110; letter-spacing: 0.16em; }
  h1 { margin: 0 0 6px; font-size: 28px; line-height: 1.15; letter-spacing: -0.02em; font-weight: 700; }
  .meta { margin: 0 0 22px; color: #62625d; font-size: 11.5px; }
  .summary { margin: 0 0 24px; padding: 14px 18px; border-radius: 10px; background: #f3f3f1; font-size: 13.5px; line-height: 1.55; }
  h2 { margin: 26px 0 8px; font-size: 15px; letter-spacing: -0.01em; page-break-after: avoid; }
  p { margin: 0 0 10px; }
  ul { margin: 0 0 12px; padding-left: 20px; }
  li { margin: 0 0 5px; }
  ul.todo { list-style: none; padding-left: 0; }
  ul.todo li { display: flex; gap: 10px; align-items: flex-start; }
  .box { flex: none; width: 13px; height: 13px; margin-top: 3px; border: 1.5px solid #111110; border-radius: 3px; font-size: 10px; line-height: 10px; text-align: center; }
  li.done { color: #9c9c96; text-decoration: line-through; }
  li.done .box { border-color: #9c9c96; }
</style></head><body>
  <div class="mark"><b>Tentey</b><span>${esc(note.kind === 'meeting' ? 'Meeting notes' : 'Notes')}</span></div>
  <h1>${esc(note.title || 'Untitled')}</h1>
  ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
  ${note.summary?.trim() ? `<div class="summary">${rich(note.summary.trim())}</div>` : ''}
  ${body.join('\n  ')}
</body></html>`;
}

/** A shared note made into a PDF on this phone, ready to send or share. */
export async function notePdf(note: SharedNote): Promise<Pending> {
  const title = note.title?.trim() || 'Untitled';
  const made = await Print.printToFileAsync({ html: noteHtml(note) });
  // Give it the note's name, so it's saved and sent as "Atlas CFO call.pdf".
  const file = new File(made.uri);
  const named = new File(Paths.cache, `${safeName(title)}.pdf`);
  if (named.exists) named.delete();
  file.move(named);
  return { id: uid(), kind: 'pdf', name: `${safeName(title)}.pdf`, mime: 'application/pdf', uri: file.uri, size: file.size, ...(made.numberOfPages ? { pages: made.numberOfPages } : {}) };
}

/** The share sheet for a PDF made on this phone. */
export async function sharePending(p: Pending): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this phone.');
  await Sharing.shareAsync(p.uri, { mimeType: p.mime, UTI: 'com.adobe.pdf' });
}
