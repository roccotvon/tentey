/**
 * Live team docs, part 1: the document model. A shared page or sheet is a Yjs document, so any
 * number of people can change it at once and every copy ends up the same.
 *
 * KEEP IN STEP: this file is the same, byte for byte, on the desktop
 * (desktop/src/renderer/src/lib/live/model.ts) and the iPhone (src/lib/live/model.ts).
 * Change both, or neither.
 *
 * A page:   meta { kind: 'page' }, title (Y.Text), blocks (Y.Array of Y.Map: id, type, text as
 *           Y.Text with b/i/u/s/c/a marks, done, indent, src, rows as Y.Array of Y.Array of Y.Text).
 * A sheet:  meta { kind: 'sheet', rows, cols, freeze }, title (Y.Text), cells (Y.Map: "A1" -> cell),
 *           widths (Y.Map: column -> px).
 *
 * Two people typing in the same line both keep their words. Two people changing the same sheet cell
 * at once: the last one wins, like Google Sheets. Dragging a block to a new place moves a copy, so
 * typing in it by someone else at that very moment can be lost.
 */
import * as Y from 'yjs';

/* ---------- what the editors see ---------- */

export type LiveBlock = { id: string; type: string; text: string; done?: boolean; indent?: number; src?: string; rows?: string[][] };
export type LivePage = { id: string; kind: 'page'; title: string; updatedAt: number; blocks: LiveBlock[]; rich: true };
export type LiveCell = { v: string } & Record<string, unknown>;
export type LiveSheet = {
  id: string;
  kind: 'sheet';
  title: string;
  updatedAt: number;
  cells: Record<string, LiveCell>;
  widths: Record<number, number>;
  rows: number;
  cols: number;
  freeze?: number;
};
export type LiveContent = LivePage | LiveSheet;
export type LiveKind = LiveContent['kind'];

/* ---------- colours ---------- */

/**
 * One colour per teammate for cursors and selections: the only colour in Tentey. Deep, warm and
 * readable on white, with white text on top. No blue.
 */
export const LIVE_COLORS = ['#C2410C', '#15803D', '#BE185D', '#7E22CE', '#A16207', '#B91C1C', '#4D7C0F', '#86198F', '#9A3412', '#57534E'];

/** Each member's colour: members sorted by id, round the palette, so every device agrees. */
export function memberColors(memberIds: string[]): Record<string, string> {
  const ids = [...new Set(memberIds)].sort();
  return Object.fromEntries(ids.map((id, i) => [id, LIVE_COLORS[i % LIVE_COLORS.length]!]));
}
/** A colour for someone not in the list (just joined): from their id. */
export function colorFromId(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return LIVE_COLORS[h % LIVE_COLORS.length]!;
}

/* ---------- inline text: runs of characters that share styles ---------- */

/** A stretch of text with one set of styles: bold, italic, underline, strike, code, and a link. */
export type Run = { t: string; b?: true; i?: true; u?: true; s?: true; c?: true; a?: string };
type Mark = 'b' | 'i' | 'u' | 's' | 'c' | 'a';
const MARKS: Mark[] = ['a', 'b', 'i', 'u', 's', 'c'];
const TAG: Record<Mark, string> = { a: 'a', b: 'b', i: 'i', u: 'u', s: 's', c: 'code' };

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#' ? codePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e.toLowerCase()] ?? m),
  );

/** A link's address if it's safe to keep: http, https or mailto. */
export function safeLink(raw: string): string | null {
  const s = raw.trim();
  if (/^mailto:[^<>"\s]+$/i.test(s)) return s;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const sameStyle = (x: Run, y: Run) => x.b === y.b && x.i === y.i && x.u === y.u && x.s === y.s && x.c === y.c && x.a === y.a;
export function normRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.t) continue;
    const last = out[out.length - 1];
    if (last && sameStyle(last, r)) out[out.length - 1] = { ...last, t: last.t + r.t };
    else out.push(r);
  }
  return out;
}
export const runsText = (runs: Run[]) => runs.map((r) => r.t).join('');

/** Runs as the small HTML a page keeps: b, i, u, s, code, a href, and br for a new line. */
export function runsToHtml(runs: Run[]): string {
  let out = '';
  const open: Mark[] = [];
  let href: string | undefined;
  const close = (k: number) => {
    while (open.length > k) out += `</${TAG[open.pop()!]}>`;
  };
  for (const r of normRuns(runs)) {
    let k = 0;
    while (k < open.length && r[open[k]!] && (open[k] !== 'a' || r.a === href)) k++;
    close(k);
    for (const m of MARKS) {
      if (!r[m] || open.includes(m)) continue;
      if (m === 'a') href = r.a;
      out += m === 'a' ? `<a href="${escAttr(r.a!)}">` : `<${TAG[m]}>`;
      open.push(m);
    }
    out += escapeHtml(r.t).replace(/\n/g, '<br>');
  }
  close(0);
  return out;
}

const NAMES: Record<string, Mark> = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', ins: 'u', s: 's', strike: 's', del: 's', code: 'c', a: 'a' };
/** A block's HTML read back into runs; anything but the allowed tags is dropped, keeping its text. */
export function parseInline(html: string): Run[] {
  const runs: Run[] = [];
  const depth: Record<Exclude<Mark, 'a'>, number> = { b: 0, i: 0, u: 0, s: 0, c: 0 };
  const links: string[] = [];
  const push = (t: string) => {
    const r: Run = { t };
    for (const m of ['b', 'i', 'u', 's', 'c'] as const) if (depth[m] > 0) r[m] = true;
    const a = links[links.length - 1];
    if (a) r.a = a;
    runs.push(r);
  };
  const re = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)|</gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[4] !== undefined || m[0] === '<') {
      push(m[4] !== undefined ? decode(m[4]) : '<');
      continue;
    }
    const tag = m[2]!.toLowerCase();
    const end = m[1] === '/';
    if (tag === 'br') {
      if (!end) push('\n');
      continue;
    }
    const mk = NAMES[tag];
    if (!mk) continue;
    if (mk === 'a') {
      if (end) links.pop();
      else {
        const h = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[3] ?? '');
        links.push(h ? (safeLink(decode(h[1] ?? h[2] ?? '')) ?? '') : '');
      }
      continue;
    }
    depth[mk] = Math.max(0, depth[mk] + (end ? -1 : 1));
  }
  return normRuns(runs);
}

export function sliceRuns(runs: Run[], from: number, to = Infinity): Run[] {
  const out: Run[] = [];
  let pos = 0;
  for (const r of runs) {
    const end = pos + r.t.length;
    const a = Math.max(from, pos);
    const z = Math.min(to, end);
    if (z > a) out.push({ ...r, t: r.t.slice(a - pos, z - pos) });
    pos = end;
  }
  return out;
}

/** Markdown-ish **bold** (how phone notes mark words) as runs. */
export function boldRuns(s: string): Run[] {
  const parts = s.split('**');
  if (parts.length % 2 === 0) return [{ t: s }];
  return normRuns(parts.map((t, i) => (i % 2 ? { t, b: true as const } : { t })));
}

/* ---------- text in a Y.Text ---------- */

type Attrs = { b?: boolean | null; i?: boolean | null; u?: boolean | null; s?: boolean | null; c?: boolean | null; a?: string | null };
const attrsOf = (r: Run): Attrs => ({ b: r.b ? true : null, i: r.i ? true : null, u: r.u ? true : null, s: r.s ? true : null, c: r.c ? true : null, a: r.a ?? null });
const styleKey = (r: Run) => `${r.b ? 1 : 0}${r.i ? 1 : 0}${r.u ? 1 : 0}${r.s ? 1 : 0}${r.c ? 1 : 0}${r.a ?? ''}`;
const isPlain = (type: string) => type === 'code';

/** A Y.Text as runs (styles from its marks). */
export function textRuns(t: Y.Text): Run[] {
  const out: Run[] = [];
  for (const op of t.toDelta() as { insert?: unknown; attributes?: Attrs }[]) {
    if (typeof op.insert !== 'string') continue;
    const r: Run = { t: op.insert };
    const a = op.attributes ?? {};
    if (a.b) r.b = true;
    if (a.i) r.i = true;
    if (a.u) r.u = true;
    if (a.s) r.s = true;
    if (a.c) r.c = true;
    if (typeof a.a === 'string' && a.a) r.a = a.a;
    out.push(r);
  }
  return normRuns(out);
}

/** The common start and end of two strings, so a change touches only the middle. */
function common(a: string, b: string): [number, number] {
  let p = 0;
  const n = Math.min(a.length, b.length);
  while (p < n && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  // Don't split a surrogate pair (an emoji).
  if (p > 0 && p < n && a.charCodeAt(p - 1) >= 0xd800 && a.charCodeAt(p - 1) <= 0xdbff) p--;
  let s = 0;
  while (s < n - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
  if (s > 0 && s < n - p && a.charCodeAt(a.length - s) >= 0xdc00 && a.charCodeAt(a.length - s) <= 0xdfff) s--;
  return [p, s];
}

/** Where an offset moves to when `from` becomes `to` (both plain text). Used to keep a caret in place. */
export function mapOffset(offset: number, from: string, to: string): number {
  const [p, s] = common(from, to);
  if (offset <= p) return offset;
  if (offset >= from.length - s) return offset + to.length - from.length;
  return to.length - s;
}

/**
 * Half an emoji (a lone surrogate) can't travel: Yjs sends text as UTF-8, which turns it into U+FFFD.
 * Writing U+FFFD here too keeps every copy the same.
 */
const whole = (s: string) => s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');

/** Makes a Y.Text say `runs`, touching only what changed: the words, then the styles. */
export function syncRuns(t: Y.Text, given: Run[]): void {
  const runs = given.map((r) => ({ ...r, t: whole(r.t) }));
  const old = textRuns(t);
  const a = runsText(old);
  const b = runsText(runs);
  const [p, s] = common(a, b);
  if (a.length - p - s > 0) t.delete(p, a.length - p - s);
  let at = p;
  for (const r of sliceRuns(runs, p, b.length - s)) {
    t.insert(at, r.t, attrsOf(r));
    at += r.t.length;
  }
  // Styles on the parts that stayed: compare character by character, apply in stretches.
  const before = (i: number) => (i < p ? i : i - b.length + a.length);
  const oldKeys: string[] = [];
  for (const r of old) for (let k = 0; k < r.t.length; k++) oldKeys.push(styleKey(r));
  const keep = (i: number) => i < p || i >= b.length - s;
  let i = 0;
  for (const r of normRuns(runs)) {
    const key = styleKey(r);
    let k = 0;
    while (k < r.t.length) {
      const start = i + k;
      if (!keep(start) || oldKeys[before(start)] === key) {
        k++;
        continue;
      }
      let end = start + 1;
      while (end < i + r.t.length && keep(end) && oldKeys[before(end)] !== key) end++;
      t.format(start, end - start, attrsOf(r));
      k = end - i;
    }
    i += r.t.length;
  }
}

/** Makes a Y.Text say `plain`; new letters take the style of the letter before them. */
export function syncPlain(t: Y.Text, given: string): void {
  const plain = whole(given);
  const a = t.toString();
  if (a === plain) return;
  const [p, s] = common(a, plain);
  if (a.length - p - s > 0) t.delete(p, a.length - p - s);
  if (plain.length - p - s > 0) t.insert(p, plain.slice(p, plain.length - s));
}

/* ---------- writing content into a doc ---------- */

const yText = (runs: Run[]) => {
  const t = new Y.Text();
  // Filled after it's in the doc (a Y.Text can't take formatted inserts before then).
  (t as unknown as { _liveRuns?: Run[] })._liveRuns = runs;
  return t;
};
const fillPending = (t: Y.Text) => {
  const p = (t as unknown as { _liveRuns?: Run[] })._liveRuns;
  if (!p) return;
  delete (t as unknown as { _liveRuns?: Run[] })._liveRuns;
  syncRuns(t, p);
};

const blockRuns = (b: LiveBlock): Run[] => (isPlain(b.type) ? (b.text ? [{ t: b.text }] : []) : parseInline(b.text));

function gridText(rows: string[][] | undefined): string[][] {
  const g = rows?.length ? rows : [['']];
  const w = Math.max(1, ...g.map((r) => r.length));
  return g.map((r) => Array.from({ length: w }, (_, c) => r[c] ?? ''));
}
function newGrid(rows: string[][]): Y.Array<Y.Array<Y.Text>> {
  const out = new Y.Array<Y.Array<Y.Text>>();
  out.push(
    rows.map((r) => {
      const row = new Y.Array<Y.Text>();
      row.push(r.map((c) => new Y.Text(c)));
      return row;
    }),
  );
  return out;
}

function newBlockMap(b: LiveBlock): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  m.set('id', b.id);
  m.set('type', b.type);
  m.set('text', yText(blockRuns(b)));
  if (b.done !== undefined) m.set('done', !!b.done);
  if (b.indent) m.set('indent', b.indent);
  if (b.src) m.set('src', b.src);
  if (b.type === 'table') m.set('rows', newGrid(gridText(b.rows)));
  return m;
}

function setOrDelete(m: Y.Map<unknown>, key: string, v: unknown) {
  if (v === undefined || v === null || v === false || v === 0 || v === '') {
    if (m.has(key)) m.delete(key);
  } else if (m.get(key) !== v) m.set(key, v);
}

function syncBlock(m: Y.Map<unknown>, b: LiveBlock) {
  if (m.get('type') !== b.type) m.set('type', b.type);
  setOrDelete(m, 'done', b.type === 'todo' ? !!b.done : undefined);
  setOrDelete(m, 'indent', b.indent);
  setOrDelete(m, 'src', b.src);
  let t = m.get('text');
  if (!(t instanceof Y.Text)) {
    t = new Y.Text();
    m.set('text', t);
  }
  syncRuns(t as Y.Text, blockRuns(b));
  if (b.type === 'table') {
    const want = gridText(b.rows);
    const g = m.get('rows');
    const have = g instanceof Y.Array ? (g as Y.Array<Y.Array<Y.Text>>) : null;
    const sameShape = have && have.length === want.length && have.toArray().every((r) => r.length === want[0]!.length);
    if (have && sameShape) {
      want.forEach((row, r) => row.forEach((cell, c) => syncPlain(have.get(r).get(c), cell)));
    } else if (!have || JSON.stringify(readGrid(have)) !== JSON.stringify(want)) {
      m.set('rows', newGrid(want));
    }
  } else if (m.has('rows')) m.delete('rows');
}

const readGrid = (g: Y.Array<Y.Array<Y.Text>>) => g.toArray().map((r) => r.toArray().map((t) => t.toString()));

/** The longest run of `seq` that's already in order: those blocks stay put; the rest move. */
function inOrder(seq: number[]): Set<number> {
  const tails: number[] = [];
  const prev: number[] = new Array(seq.length).fill(-1);
  const at: number[] = [];
  seq.forEach((v, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]!]! < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
    at[i] = lo;
  });
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) keep.add(i);
  return keep;
}

function syncBlocks(arr: Y.Array<Y.Map<unknown>>, given: LiveBlock[]) {
  // One block per id, the first one wins (two people moving the same block at once leave two copies).
  const wantSeen = new Set<string>();
  const want = given.filter((b) => !wantSeen.has(b.id) && !!wantSeen.add(b.id));
  const wantAt = new Map(want.map((b, i) => [b.id, i]));
  // Gone, or a later copy of the same block: delete.
  const firstAt = new Map<string, number>();
  arr.toArray().forEach((m, i) => {
    const id = m.get('id') as string;
    if (!firstAt.has(id)) firstAt.set(id, i);
  });
  for (let i = arr.length - 1; i >= 0; i--) {
    const id = arr.get(i).get('id') as string;
    if (!wantAt.has(id) || firstAt.get(id) !== i) arr.delete(i, 1);
  }
  // Blocks out of order: take them out, they go back in below.
  const order = arr.toArray().map((m) => wantAt.get(m.get('id') as string)!);
  const keep = inOrder(order);
  for (let i = order.length - 1; i >= 0; i--) if (!keep.has(i)) arr.delete(i, 1);
  // Walk the wanted list: update what's there, put in what isn't.
  let pos = 0;
  const fresh: Y.Map<unknown>[] = [];
  for (const b of want) {
    const here = pos < arr.length ? arr.get(pos) : null;
    if (here && here.get('id') === b.id) syncBlock(here, b);
    else {
      const m = newBlockMap(b);
      arr.insert(pos, [m]);
      fresh.push(m);
    }
    pos++;
  }
  for (const m of fresh) fillPending(m.get('text') as Y.Text);
}

/** Puts a page or sheet into a doc, changing only what differs. */
export function writeContent(doc: Y.Doc, content: LiveContent, origin: unknown = null): void {
  doc.transact(() => {
    const meta = doc.getMap<unknown>('meta');
    if (meta.get('kind') !== content.kind) meta.set('kind', content.kind);
    syncPlain(doc.getText('title'), content.title);
    if (content.kind === 'page') {
      syncBlocks(doc.getArray<Y.Map<unknown>>('blocks'), content.blocks);
      return;
    }
    for (const [k, v] of [['rows', content.rows], ['cols', content.cols], ['freeze', content.freeze ?? 0]] as const) if (meta.get(k) !== v) meta.set(k, v);
    const cells = doc.getMap<LiveCell>('cells');
    for (const k of [...cells.keys()]) if (!content.cells[k]) cells.delete(k);
    for (const [k, c] of Object.entries(content.cells)) {
      const have = cells.get(k);
      if (have !== c && JSON.stringify(have) !== JSON.stringify(c)) cells.set(k, { ...c });
    }
    const widths = doc.getMap<number>('widths');
    for (const k of [...widths.keys()]) if (content.widths[Number(k)] === undefined) widths.delete(k);
    for (const [k, w] of Object.entries(content.widths)) if (widths.get(k) !== w) widths.set(k, w);
  }, origin);
}

/** A new doc holding a page or sheet. */
export function seedDoc(content: LiveContent): Y.Doc {
  const doc = new Y.Doc();
  writeContent(doc, content);
  return doc;
}

/* ---------- reading a doc back out ---------- */

/**
 * Reads a doc as a page or sheet. Blocks and cells that didn't change since the last read come back
 * as the same objects, so editors redraw only what changed.
 */
export class Reader {
  private blockCache = new WeakMap<Y.Map<unknown>, LiveBlock>();
  private last: LiveContent | null = null;
  private dirty = true;
  private cells: Record<string, LiveCell> = {};
  private cellsDirty = true;
  private changedCells: Set<string> | null = null;
  private stamp = Date.now();

  constructor(
    private doc: Y.Doc,
    private id: string,
  ) {
    doc.getArray<Y.Map<unknown>>('blocks').observeDeep((events) => {
      for (const e of events) {
        // The block an edit happened in: the Y.Map right under the blocks list.
        let t: Y.AbstractType<unknown> | null = e.target;
        while (t && t.parent && t.parent !== doc.getArray('blocks')) t = t.parent as Y.AbstractType<unknown>;
        if (t instanceof Y.Map) this.blockCache.delete(t);
      }
      this.touch();
    });
    doc.getMap<LiveCell>('cells').observe((e) => {
      this.changedCells ??= new Set();
      for (const k of e.keysChanged) this.changedCells.add(k);
      this.touch();
    });
    for (const name of ['title', 'meta', 'widths'] as const) (name === 'title' ? doc.getText(name) : doc.getMap(name)).observe(() => this.touch());
  }

  private touch() {
    this.dirty = true;
    this.stamp = Date.now();
  }

  kind(): LiveKind | null {
    const k = this.doc.getMap<unknown>('meta').get('kind');
    return k === 'page' || k === 'sheet' ? k : null;
  }

  read(): LiveContent | null {
    if (!this.dirty && this.last) return this.last;
    const kind = this.kind();
    if (!kind) return null;
    const title = this.doc.getText('title').toString();
    if (kind === 'page') {
      const ids = new Set<string>();
      const blocks = this.doc
        .getArray<Y.Map<unknown>>('blocks')
        .toArray()
        .filter((m) => {
          // A second copy of a block (two people moved it at once) is left out; the next write removes it.
          const id = String(m.get('id'));
          return !ids.has(id) && !!ids.add(id);
        })
        .map((m) => {
          const hit = this.blockCache.get(m);
          if (hit) return hit;
          const b = readBlock(m);
          this.blockCache.set(m, b);
          return b;
        });
      this.last = { id: this.id, kind: 'page', title, updatedAt: this.stamp, rich: true, blocks: blocks.length ? blocks : [{ id: `${this.id}-first`, type: 'p', text: '' }] };
    } else {
      const ymap = this.doc.getMap<LiveCell>('cells');
      if (this.cellsDirty || !this.changedCells) {
        this.cells = Object.fromEntries([...ymap.entries()].map(([k, v]) => [k, { ...v }]));
        this.cellsDirty = false;
      } else if (this.changedCells.size) {
        const next = { ...this.cells };
        for (const k of this.changedCells) {
          const v = ymap.get(k);
          if (v) next[k] = { ...v };
          else delete next[k];
        }
        this.cells = next;
      }
      this.changedCells = new Set();
      const meta = this.doc.getMap<unknown>('meta');
      const num = (k: string, d: number) => (typeof meta.get(k) === 'number' ? (meta.get(k) as number) : d);
      const widths: Record<number, number> = {};
      for (const [k, w] of this.doc.getMap<number>('widths').entries()) if (typeof w === 'number') widths[Number(k)] = w;
      this.last = { id: this.id, kind: 'sheet', title, updatedAt: this.stamp, cells: this.cells, widths, rows: num('rows', 100), cols: num('cols', 26), freeze: num('freeze', 0) || undefined };
    }
    this.dirty = false;
    return this.last;
  }
}

function readBlock(m: Y.Map<unknown>): LiveBlock {
  const type = String(m.get('type') ?? 'p');
  const t = m.get('text');
  const runs = t instanceof Y.Text ? textRuns(t) : [];
  const b: LiveBlock = { id: String(m.get('id')), type, text: isPlain(type) ? runsText(runs) : runsToHtml(runs) };
  if (type === 'todo') b.done = !!m.get('done');
  const indent = m.get('indent');
  if (typeof indent === 'number' && indent > 0) b.indent = indent;
  const src = m.get('src');
  if (typeof src === 'string' && src) b.src = src;
  const g = m.get('rows');
  if (type === 'table') b.rows = g instanceof Y.Array ? readGrid(g as Y.Array<Y.Array<Y.Text>>) : [['']];
  return b;
}

/* ---------- finding things in a doc ---------- */

export function blockMap(doc: Y.Doc, id: string): Y.Map<unknown> | null {
  for (const m of doc.getArray<Y.Map<unknown>>('blocks')) if (m.get('id') === id) return m;
  return null;
}
/** The Y.Text a cursor lives in: the title, a block's text, or a table cell. */
export function textAt(doc: Y.Doc, block: string, cell?: [number, number]): Y.Text | null {
  if (block === '#title') return doc.getText('title');
  const m = blockMap(doc, block);
  if (!m) return null;
  if (cell) {
    const g = m.get('rows');
    if (!(g instanceof Y.Array)) return null;
    const row = (g as Y.Array<Y.Array<Y.Text>>).get(cell[0]);
    return row?.get(cell[1]) ?? null;
  }
  const t = m.get('text');
  return t instanceof Y.Text ? t : null;
}

/* ---------- small edits, for the iPhone's editor ---------- */

/** Types into a block: the words change, the styles around them stay. */
export function editBlockText(doc: Y.Doc, id: string, plain: string, origin: unknown) {
  doc.transact(() => {
    const t = textAt(doc, id);
    if (t) syncPlain(t, plain);
  }, origin);
}
export function editTitle(doc: Y.Doc, title: string, origin: unknown) {
  doc.transact(() => syncPlain(doc.getText('title'), title), origin);
}
export function setBlock(doc: Y.Doc, id: string, props: { type?: string; done?: boolean; indent?: number }, origin: unknown) {
  doc.transact(() => {
    const m = blockMap(doc, id);
    if (!m) return;
    if (props.type && m.get('type') !== props.type) m.set('type', props.type);
    if (props.done !== undefined) setOrDelete(m, 'done', props.done);
    if (props.indent !== undefined) setOrDelete(m, 'indent', props.indent);
  }, origin);
}
/** Splits a block's text at `at` (plain offset): the rest goes into a new block after it. */
export function splitBlock(doc: Y.Doc, id: string, at: number, newId: string, newType: string, origin: unknown) {
  doc.transact(() => {
    const arr = doc.getArray<Y.Map<unknown>>('blocks');
    const i = arr.toArray().findIndex((m) => m.get('id') === id);
    if (i < 0) return;
    const m = arr.get(i);
    const t = m.get('text') as Y.Text;
    const rest = sliceRuns(textRuns(t), at);
    const len = t.length;
    if (len > at) t.delete(at, len - at);
    const n = newBlockMap({ id: newId, type: newType, text: '', ...(newType === 'todo' ? { done: false } : {}), ...(m.get('indent') ? { indent: m.get('indent') as number } : {}) });
    arr.insert(i + 1, [n]);
    syncRuns(n.get('text') as Y.Text, rest);
  }, origin);
}
/** Joins a block onto the one before it (Backspace at its start); returns where the caret goes. */
export function joinBlock(doc: Y.Doc, id: string, origin: unknown): { id: string; at: number } | null {
  let out: { id: string; at: number } | null = null;
  doc.transact(() => {
    const arr = doc.getArray<Y.Map<unknown>>('blocks');
    const i = arr.toArray().findIndex((m) => m.get('id') === id);
    if (i <= 0) return;
    const prev = arr.get(i - 1);
    const pt = prev.get('text');
    const ct = arr.get(i).get('text');
    if (!(pt instanceof Y.Text) || ['divider', 'image', 'table', 'code'].includes(String(prev.get('type')))) {
      if (ct instanceof Y.Text && ct.length === 0) arr.delete(i, 1);
      return;
    }
    const at = pt.length;
    const moved = ct instanceof Y.Text ? textRuns(ct) : [];
    let k = at;
    for (const r of moved) {
      pt.insert(k, r.t, attrsOf(r));
      k += r.t.length;
    }
    arr.delete(i, 1);
    out = { id: String(prev.get('id')), at };
  }, origin);
  return out;
}
export function removeBlock(doc: Y.Doc, id: string, origin: unknown) {
  doc.transact(() => {
    const arr = doc.getArray<Y.Map<unknown>>('blocks');
    const i = arr.toArray().findIndex((m) => m.get('id') === id);
    if (i >= 0) arr.delete(i, 1);
  }, origin);
}
export function editTableCell(doc: Y.Doc, id: string, r: number, c: number, plain: string, origin: unknown) {
  doc.transact(() => {
    const t = textAt(doc, id, [r, c]);
    if (t) syncPlain(t, plain);
  }, origin);
}
/** Sets one sheet cell (null clears it). */
export function setCell(doc: Y.Doc, ref: string, cell: LiveCell | null, origin: unknown) {
  doc.transact(() => {
    const cells = doc.getMap<LiveCell>('cells');
    if (!cell || (!cell.v && Object.keys(cell).length <= 1)) cells.delete(ref);
    else cells.set(ref, { ...cell });
    const meta = doc.getMap<unknown>('meta');
    const m = /^([A-Z]+)(\d+)$/.exec(ref);
    if (m) {
      const row = Number(m[2]);
      if (row + 3 > ((meta.get('rows') as number) ?? 100)) meta.set('rows', row + 50);
    }
  }, origin);
}

/* ---------- notes into pages ---------- */

/** A phone note's blocks (h, li, todo, p, with **bold**) as a page. */
export function pageFromNote(id: string, n: { title: string; summary?: string; blocks?: { id?: string; type: string; text: string; done?: boolean }[] }): LivePage {
  let k = 0;
  const bid = () => `${id}-${(k++).toString(36)}`;
  const blocks: LiveBlock[] = [];
  if (n.summary?.trim()) blocks.push({ id: bid(), type: 'callout', text: runsToHtml(boldRuns(n.summary.trim())) });
  for (const b of n.blocks ?? []) {
    const text = runsToHtml(boldRuns(b.text ?? ''));
    if (b.type === 'h') blocks.push({ id: bid(), type: 'h2', text });
    else if (b.type === 'li') blocks.push({ id: bid(), type: 'li', text });
    else if (b.type === 'todo') blocks.push({ id: bid(), type: 'todo', text, done: !!b.done });
    else blocks.push({ id: bid(), type: 'p', text });
  }
  if (!blocks.length) blocks.push({ id: bid(), type: 'p', text: '' });
  return { id, kind: 'page', title: n.title, updatedAt: Date.now(), blocks, rich: true };
}

/** A page as a chat card's snapshot (what older apps show, and the chat list's preview). */
export function snapshotOf(content: LiveContent): { title: string; summary: string; blocks: { id: string; type: string; text: string; done?: boolean }[] } {
  const blocks: { id: string; type: string; text: string; done?: boolean }[] = [];
  if (content.kind === 'page') {
    for (const b of content.blocks) {
      if (b.type === 'divider' || b.type === 'image' || b.type === 'table') continue;
      const runs = isPlain(b.type) ? [{ t: b.text }] : parseInline(b.text);
      const t = runs
        .map((r) => (r.b && r.t.trim() ? `**${r.t}**` : r.t))
        .join('')
        .replace(/\n/g, ' ')
        .trim();
      if (!t) continue;
      const type = /^h[123]$/.test(b.type) ? 'h' : b.type === 'li' || b.type === 'ol' ? 'li' : b.type === 'todo' ? 'todo' : 'p';
      blocks.push({ id: b.id, type, text: t, ...(b.type === 'todo' ? { done: !!b.done } : {}) });
      if (blocks.length >= 200) break;
    }
  } else {
    const rows = new Map<number, string[]>();
    for (const [ref, c] of Object.entries(content.cells)) {
      const m = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!m || !c.v) continue;
      const r = Number(m[2]);
      if (r > 200) continue;
      rows.set(r, [...(rows.get(r) ?? []), String(c.v)]);
    }
    for (const r of [...rows.keys()].sort((x, y) => x - y)) blocks.push({ id: `r${r}`, type: 'p', text: rows.get(r)!.join('  ·  ') });
  }
  const first = blocks.find((b) => b.type === 'p')?.text.replace(/\*\*/g, '') ?? '';
  return { title: content.title.trim() || (content.kind === 'sheet' ? 'Untitled sheet' : 'Untitled'), summary: first.slice(0, 280), blocks };
}
