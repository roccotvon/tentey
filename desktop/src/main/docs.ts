import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';

/**
 * Docs live on this computer for now: one JSON file each in the app's folder, written to a
 * temporary file first so a crash never leaves half a doc. (Sharing them with a team needs a
 * table on the server; until then they're yours, on this computer.)
 */
const dir = () => {
  const d = join(app.getPath('userData'), 'docs');
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
  return d;
};
const safe = (id: string) => /^[a-z0-9-]{6,64}$/i.test(id);

export type DocMeta = { id: string; kind: 'page' | 'sheet'; title: string; updatedAt: number };

export function listDocs(): DocMeta[] {
  const out: DocMeta[] = [];
  for (const f of readdirSync(dir())) {
    if (!f.endsWith('.json')) continue;
    try {
      const d = JSON.parse(readFileSync(join(dir(), f), 'utf8')) as DocMeta;
      out.push({ id: d.id, kind: d.kind, title: d.title, updatedAt: d.updatedAt });
    } catch {
      /* skip a file that isn't a doc */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getDoc(id: string): unknown {
  if (!safe(id)) return null;
  const f = join(dir(), `${id}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
}

export function saveDoc(doc: { id: string }): void {
  if (!doc || !safe(doc.id)) throw new Error('Bad doc');
  const f = join(dir(), `${doc.id}.json`);
  writeFileSync(`${f}.tmp`, JSON.stringify(doc));
  renameSync(`${f}.tmp`, f);
}

export function deleteDoc(id: string): void {
  if (safe(id)) rmSync(join(dir(), `${id}.json`), { force: true });
}

/** Asks where to save an export, then writes it. Returns false if they cancelled. */
export async function exportFile(win: BrowserWindow | null, name: string, ext: string, data: Uint8Array | string): Promise<boolean> {
  const filters = { xlsx: 'Excel workbook', csv: 'CSV', md: 'Markdown', pdf: 'PDF', html: 'Web page', docx: 'Word document' } as Record<string, string>;
  const opts = { defaultPath: join(app.getPath('documents'), `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled'}.${ext}`), filters: [{ name: filters[ext] ?? ext, extensions: [ext] }] };
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return false;
  writeFileSync(r.filePath, typeof data === 'string' ? data : Buffer.from(data));
  return true;
}
