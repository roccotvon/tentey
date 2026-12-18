import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BrowserWindow } from 'electron';

import { buildDocx, type DocxPage } from './docx';
import { buildXlsx, type XSheet } from './xlsx';

/**
 * A doc made into a file: PDF, Word, Excel, CSV or Markdown. Exporting, saving several at once and
 * attaching to an email all build their files here, so they always match.
 */

export type FileFormat = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'md';
export const FORMATS: FileFormat[] = ['pdf', 'docx', 'xlsx', 'csv', 'md'];
export type Made = { ext: FileFormat; mime: string; data: Buffer };

const MIME: Record<FileFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  md: 'text/markdown',
};

/** A file name Windows and macOS both accept. */
export const fileName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled';

/** Builds the file, or null when the payload isn't the right shape for the format. */
export async function makeFile(format: string, title: string, payload: unknown): Promise<Made | null> {
  const f = format as FileFormat;
  if (!FORMATS.includes(f)) return null;
  const out = (data: Buffer | string): Made => ({ ext: f, mime: MIME[f], data: typeof data === 'string' ? Buffer.from(data, 'utf8') : data });
  if (f === 'xlsx') {
    if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { rows?: unknown }).rows)) return null;
    return out(buildXlsx({ ...(payload as XSheet), name: title }));
  }
  if (f === 'csv' || f === 'md') return out(String(payload ?? ''));
  if (f === 'docx') {
    // The page itself; buildDocx reads only what it knows and escapes all of it.
    if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { blocks?: unknown }).blocks)) return null;
    return out(buildDocx({ ...(payload as DocxPage), title }));
  }
  // PDF: the page's HTML, printed by an invisible window that runs no scripts.
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(String(payload ?? ''))}`);
    const pdf = await win.webContents.printToPDF({ printBackground: true, margins: { top: 0.7, bottom: 0.7, left: 0.75, right: 0.75 }, pageSize: 'Letter' });
    return out(Buffer.from(pdf));
  } finally {
    win.destroy();
  }
}

/** Writes each file into `folder`, adding (2), (3) when a name is taken. Returns how many it wrote. */
export async function writeAll(folder: string, items: { format: string; name: string; payload: unknown }[]): Promise<number> {
  let n = 0;
  for (const it of items.slice(0, 50)) {
    const made = await makeFile(it.format, String(it.name ?? 'Untitled'), it.payload);
    if (!made) continue;
    const base = fileName(String(it.name ?? ''));
    let path = join(folder, `${base}.${made.ext}`);
    for (let k = 2; existsSync(path); k++) path = join(folder, `${base} (${k}).${made.ext}`);
    writeFileSync(path, made.data);
    n++;
  }
  return n;
}
