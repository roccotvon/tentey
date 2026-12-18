import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { app, BrowserWindow, dialog, shell } from 'electron';

import { fileName, makeFile } from './docFiles';

/**
 * Files in chats: counting a PDF's pages, making a PDF from a note or a doc, opening a PDF in its
 * own window, and saving a file someone sent. The page uploads and downloads the bytes itself
 * (through Supabase, with your session); everything that touches the computer happens here.
 */

const MAX = 25 * 1024 * 1024;

/** How many pages a PDF has, or null when it can't tell (a damaged or unusual file). */
export function pdfPages(data: Uint8Array): number | null {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (buf.subarray(0, 1024).indexOf('%PDF-') < 0) return null;
  // The page tree's root says how many pages there are. Newer PDFs keep it inside compressed
  // object streams, so those are opened too.
  const texts = [buf.toString('latin1')];
  const raw = texts[0]!;
  const streams = /\/Type\s*\/ObjStm[\s\S]{0,400}?stream\r?\n/g;
  for (let m = streams.exec(raw), n = 0; m && n < 200; m = streams.exec(raw), n++) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    try {
      texts.push(inflateSync(buf.subarray(start, end)).toString('latin1'));
    } catch {
      /* not deflated, or damaged: skip it */
    }
  }
  let most = 0;
  let leaves = 0;
  for (const t of texts) {
    for (const m of t.matchAll(/<<(?:(?!<<|>>)[\s\S])*?\/Type\s*\/Pages\b(?:(?!<<|>>)[\s\S])*?>>/g)) {
      const count = /\/Count\s+(\d+)/.exec(m[0]);
      if (count) most = Math.max(most, Number(count[1]));
    }
    leaves += [...t.matchAll(/\/Type\s*\/Page(?![a-zA-Z])/g)].length;
  }
  return most || leaves || null;
}

/** A note or a doc page (its HTML) printed to a PDF, with its page count. */
export async function makePdf(title: string, html: string): Promise<{ data: Uint8Array; pages: number | null } | null> {
  const made = await makeFile('pdf', title, html);
  if (!made) return null;
  return { data: new Uint8Array(made.data), pages: pdfPages(made.data) };
}

/** Asks where to save a file from a chat, then writes it. False if they cancelled. */
export async function saveChatFile(win: BrowserWindow | null, name: string, data: Uint8Array): Promise<boolean> {
  if (!(data instanceof Uint8Array) || data.byteLength > MAX * 2) return false;
  const clean = fileName(name);
  const ext = /\.([a-z0-9]{1,5})$/i.exec(clean)?.[1]?.toLowerCase() ?? '';
  const kinds: Record<string, string> = { pdf: 'PDF', jpg: 'JPEG image', jpeg: 'JPEG image', png: 'PNG image', gif: 'GIF image', webp: 'WebP image' };
  const opts = { defaultPath: join(app.getPath('downloads'), clean), filters: ext ? [{ name: kinds[ext] ?? ext.toUpperCase(), extensions: [ext] }] : [] };
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return false;
  writeFileSync(r.filePath, Buffer.from(data));
  return true;
}

const viewers = new Set<BrowserWindow>();

/**
 * Opens a PDF someone sent in its own window, in the PDF reader built into the app (zoom, search,
 * print and save are on its toolbar). The copy on disk is removed when the window closes.
 */
export async function openPdf(parent: BrowserWindow | null, name: string, data: Uint8Array): Promise<boolean> {
  if (!(data instanceof Uint8Array) || !data.byteLength || data.byteLength > MAX * 2) return false;
  const dir = join(app.getPath('temp'), 'tentey-files', Math.random().toString(36).slice(2, 10));
  mkdirSync(dir, { recursive: true });
  const base = fileName(name).replace(/\.pdf$/i, '');
  const path = join(dir, `${base}.pdf`);
  writeFileSync(path, Buffer.from(data));
  const b = parent?.getBounds();
  const win = new BrowserWindow({
    width: 860,
    height: Math.min(1100, Math.max(640, (b?.height ?? 900) - 40)),
    ...(b ? { x: b.x + 60, y: b.y + 30 } : {}),
    title: base,
    backgroundColor: '#FFFFFF',
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, javascript: true, plugins: true },
  });
  viewers.add(win);
  win.on('page-title-updated', (e) => e.preventDefault());
  // Links inside the PDF open in the browser, never in this window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) {
      e.preventDefault();
      if (/^https:\/\//.test(url)) void shell.openExternal(url);
    }
  });
  win.on('closed', () => {
    viewers.delete(win);
    rmSync(dir, { recursive: true, force: true });
  });
  try {
    await win.loadFile(path);
    return true;
  } catch {
    // No reader in this build: the computer's own PDF app opens it instead.
    win.destroy();
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, Buffer.from(data));
    return (await shell.openPath(path)) === '';
  }
}
