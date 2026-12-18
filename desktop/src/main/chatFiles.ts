import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
  // Only this PDF (a page jump inside it) stays here. Any other file: link, a network share or a
  // page on this computer, is refused: a PDF from a chat could leak the sign-in to a share or run
  // a page's scripts. Web links open in the browser.
  const self = pathToFileURL(path).href;
  win.webContents.on('will-navigate', (e, url) => {
    if (url === self || url.startsWith(`${self}#`)) return;
    e.preventDefault();
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
  });
  win.webContents.on('will-redirect', (e, url) => {
    if (url !== self && !url.startsWith(`${self}#`)) e.preventDefault();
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
    const opened = (await shell.openPath(path)) === '';
    // The other app has it open by now; the copy goes after a minute.
    setTimeout(() => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Still open in that app (Windows locks it): the temp folder is cleared by the system later.
      }
    }, 60_000);
    return opened;
  }
}

/* ---------- Page previews ---------- */

/** Where the page sits in a capture of the reader: the widest white run across a row, from its top. */
function pageBox(img: Electron.NativeImage): Electron.Rectangle | null {
  const { width: W, height: H } = img.getSize();
  if (!W || !H) return null;
  const b = img.toBitmap();
  const white = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return b[i]! > 232 && b[i + 1]! > 232 && b[i + 2]! > 232;
  };
  let best: [number, number] = [0, -1];
  for (const f of [0.08, 0.2, 0.35]) {
    const y = Math.floor(H * f);
    let s = -1;
    for (let x = 0; x <= W; x++) {
      const w = x < W && white(x, y);
      if (w && s < 0) s = x;
      if (!w && s >= 0) {
        if (x - s > best[1] - best[0]) best = [s, x];
        s = -1;
      }
    }
  }
  const [x0, x1] = best;
  const width = x1 - x0;
  if (width < W * 0.2) return null;
  const mid = Math.floor((x0 + x1) / 2);
  let y = 0;
  while (y < H && !white(mid, y) && !white(x0 + 2, y)) y++;
  // The top of the page, cut to a portrait card at most.
  const height = Math.min(H - y - 2, Math.round(width * 1.3));
  return height < 50 ? null : { x: x0, y, width, height };
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * A picture of a PDF's first page (a JPEG about 480 wide) for the card in the chat, or null when the
 * page can't be drawn in a few seconds. The PDF is drawn in a hidden window by the same sandboxed
 * reader that opens them, one at a time.
 */
export function pdfThumb(data: Uint8Array): Promise<Uint8Array | null> {
  const run = async (): Promise<Uint8Array | null> => {
    if (!(data instanceof Uint8Array) || !data.byteLength || data.byteLength > MAX * 2) return null;
    const dir = join(app.getPath('temp'), 'tentey-files', `t${Math.random().toString(36).slice(2, 10)}`);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'page.pdf');
    writeFileSync(path, Buffer.from(data));
    const win = new BrowserWindow({
      show: false,
      width: 1300,
      height: 1000,
      paintWhenInitiallyHidden: true,
      backgroundColor: '#282828',
      webPreferences: { sandbox: true, contextIsolation: true, javascript: true, plugins: true },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    try {
      await win.loadURL(`${pathToFileURL(path).href}#toolbar=0&navpanes=0&scrollbar=0&view=Fit`);
      for (let i = 0; i < 24; i++) {
        await new Promise((r) => setTimeout(r, 250));
        if (win.isDestroyed()) return null;
        if (!pageBox(await win.webContents.capturePage())) continue;
        // Drawn: give the rest of the page a moment, then take it.
        await new Promise((r) => setTimeout(r, 400));
        const img = await win.webContents.capturePage();
        const box = pageBox(img);
        if (!box) return null;
        return new Uint8Array(img.crop(box).resize({ width: 480, quality: 'best' }).toJPEG(80));
      }
      return null;
    } catch {
      return null;
    } finally {
      if (!win.isDestroyed()) win.destroy();
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => null);
  return next;
}
