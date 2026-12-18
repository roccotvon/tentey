import '../views/pages.css';

import {
  ArrowDown,
  ArrowUp,
  Bold,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code,
  Copy,
  Ellipsis,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Italic,
  Lightbulb,
  Link,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Strikethrough,
  Table,
  Trash2,
  Type,
  Underline,
  Unlink,
} from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type ComponentType,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import {
  cutRuns,
  escapeHtml,
  hasMark,
  inlineText,
  insertRuns,
  isList,
  linkAround,
  listNumbers,
  markdownBlocks,
  markRuns,
  migratePage,
  newBlock,
  normRuns,
  olLabel,
  pageWords,
  parseInline,
  runsText,
  runsToHtml,
  safeHref,
  sliceRuns,
  type Block,
  type BlockType,
  type Mark,
  type Page,
  type Run,
} from '@/lib/docs';
import { mapOffset } from '@/lib/live/model';

import { TentIcon } from './TentMark';

/** A teammate's cursor in a live page, worked out against what's on screen. */
export type PagePeer = { key: string; name: string; color: string; block: string; from: number; to: number; cell?: [number, number]; moved: number };
/** A live page (shared with a team): others' cursors, telling them where yours is, and undo of your own edits only. */
export type PageLive = { peers: PagePeer[]; onCaret: (c: { block: string; from: number; to: number; cell?: [number, number] } | null) => void; onUndo: (redo: boolean) => void };

/**
 * A page you write like Notion: one block per line. Markdown shortcuts as you type ("# " for a
 * heading, "- " for a list, "[] " for a to-do, "> " for a quote, "```" for code, "---" for a line,
 * and **bold**, *italic*, `code`, ~~strike~~ inside a line), "/" for a menu of blocks, Ctrl+B, I, U,
 * E, K and Ctrl+Shift+X for styles, Ctrl+Alt+0 to 6 to turn a block into another kind, and Ctrl+Z to
 * undo anything on the page.
 */

type Icon = ComponentType<{ size?: number; strokeWidth?: number }>;
const KINDS: { type: BlockType; label: string; hint: string; icon: Icon; keys: string }[] = [
  { type: 'p', label: 'Text', hint: 'Plain writing', icon: Type, keys: 'Ctrl+Alt+0' },
  { type: 'h1', label: 'Heading 1', hint: 'Big section heading', icon: Heading1, keys: 'Ctrl+Alt+1' },
  { type: 'h2', label: 'Heading 2', hint: 'Medium heading', icon: Heading2, keys: 'Ctrl+Alt+2' },
  { type: 'h3', label: 'Heading 3', hint: 'Small heading', icon: Heading3, keys: 'Ctrl+Alt+3' },
  { type: 'todo', label: 'To-do', hint: 'Track a task', icon: CheckSquare, keys: 'Ctrl+Alt+4' },
  { type: 'li', label: 'Bulleted list', hint: 'A simple list', icon: List, keys: 'Ctrl+Alt+5' },
  { type: 'ol', label: 'Numbered list', hint: 'A list in order', icon: ListOrdered, keys: 'Ctrl+Alt+6' },
  { type: 'quote', label: 'Quote', hint: 'Set a passage apart', icon: Quote, keys: '' },
  { type: 'callout', label: 'Callout', hint: 'A note that stands out', icon: Lightbulb, keys: '' },
  { type: 'code', label: 'Code', hint: 'Monospace, keeps spacing', icon: Code, keys: '' },
  { type: 'image', label: 'Image', hint: 'Add a picture from this computer', icon: ImageIcon, keys: '' },
  { type: 'table', label: 'Table', hint: 'A simple grid', icon: Table, keys: '' },
  { type: 'divider', label: 'Divider', hint: 'A line between sections', icon: Minus, keys: '' },
];
/** Kinds a line of text can turn into. */
/** "/" then Ask Tentey: write here from a prompt. Not a block of its own; it opens Ask Tentey in Docs. */
const ASK_KIND = { type: 'ask' as BlockType, label: 'Ask Tentey', hint: 'Write here from a prompt or your meeting notes', icon: TentIcon as Icon, keys: 'Ctrl+J' };
const TEXT_KINDS = KINDS.filter((k) => !['image', 'table', 'divider'].includes(k.type));
const PLACEHOLDER: Partial<Record<BlockType, string>> = {
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  li: 'List',
  ol: 'List',
  todo: 'To-do',
  quote: 'Quote',
  callout: 'Callout',
  code: 'Code',
  image: 'Add a caption',
};
const FORMATS: { mark: Mark; label: string; keys: string; icon: Icon }[] = [
  { mark: 'b', label: 'Bold', keys: 'Ctrl+B', icon: Bold },
  { mark: 'i', label: 'Italic', keys: 'Ctrl+I', icon: Italic },
  { mark: 'u', label: 'Underline', keys: 'Ctrl+U', icon: Underline },
  { mark: 's', label: 'Strikethrough', keys: 'Ctrl+Shift+X', icon: Strikethrough },
  { mark: 'c', label: 'Code', keys: 'Ctrl+E', icon: Code },
  { mark: 'a', label: 'Link', keys: 'Ctrl+K', icon: Link },
];
/** Markdown at the start of a line that turns it into another kind of block. */
const SHORTCUTS: [RegExp, BlockType][] = [
  [/^# /, 'h1'],
  [/^## /, 'h2'],
  [/^### /, 'h3'],
  [/^[-*+] \[ ?\] /, 'todo'],
  [/^\[ ?\] /, 'todo'],
  [/^[-*+] /, 'li'],
  [/^1[.)] /, 'ol'],
  [/^> /, 'quote'],
];
/** Markdown inside a line, applied when the closing mark is typed: [pattern, style, marker length]. */
const INLINE: [RegExp, Mark, number][] = [
  [/\*\*([^*\s](?:[^*\n]*[^*\s])?)\*\*$/, 'b', 2],
  [/~~([^~\s](?:[^~\n]*[^~\s])?)~~$/, 's', 2],
  [/`([^`\n]+)`$/, 'c', 1],
  [/(?:^|[^*\w])\*([^*\s](?:[^*\n]*[^*\s])?)\*$/, 'i', 1],
  [/(?:^|[^_\w])_([^_\s](?:[^_\n]*[^_\s])?)_$/, 'i', 1],
];
const MAX_INDENT = 4;
const TITLE = '#title';
const RICH_TAGS = new Set(['B', 'I', 'U', 'S', 'CODE', 'A', 'BR']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META', 'LINK', 'TEMPLATE', 'IMG', 'SVG', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'NOSCRIPT']);
const BLOCKISH = /^(DIV|P|LI|H[1-6]|TR|BLOCKQUOTE|PRE|SECTION|ARTICLE|UL|OL|TABLE|HEADER|FOOTER|FIGURE|FIGCAPTION|DD|DT)$/;

type Caret = { id: string; at: number | 'end'; to?: number; cell?: [number, number]; figure?: boolean };
type Snap = { blocks: Block[]; title: string; caret: Caret | null };
type Kind = 'struct' | 'type';

/* ----- Text and the DOM: character offsets count a line break as one character ----- */

function lenOf(n: Node): number {
  if (n.nodeType === Node.TEXT_NODE) return (n as Text).data.length;
  if (n.nodeName === 'BR') return 1;
  let s = 0;
  for (const c of Array.from(n.childNodes)) s += lenOf(c);
  return s;
}
/** The character offset of a point inside a block. */
function offsetOf(root: HTMLElement, node: Node, off: number): number {
  const r = document.createRange();
  r.selectNodeContents(root);
  try {
    r.setEnd(node, off);
  } catch {
    return lenOf(root);
  }
  return lenOf(r.cloneContents());
}
/** The point in a block at a character offset. */
function pointAt(root: HTMLElement, offset: number): [Node, number] {
  let left = offset;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const len = (n as Text).data.length;
      if (left <= len) return [n, left];
      left -= len;
    } else if (n.nodeName === 'BR') {
      if (left === 0) return [n.parentNode!, Array.prototype.indexOf.call(n.parentNode!.childNodes, n)];
      left -= 1;
    }
  }
  return [root, root.childNodes.length];
}
/** The selection inside a block, as character offsets. */
function getSel(el: HTMLElement): [number, number] | null {
  const s = window.getSelection();
  if (!s || !s.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
  return [offsetOf(el, r.startContainer, r.startOffset), offsetOf(el, r.endContainer, r.endOffset)];
}
function setSel(el: HTMLElement, from: number, to = from) {
  if (document.activeElement !== el) el.focus();
  const s = window.getSelection();
  if (!s) return;
  const r = document.createRange();
  const [a, ao] = pointAt(el, from);
  const [z, zo] = pointAt(el, Math.max(from, to));
  r.setStart(a, ao);
  r.setEnd(z, zo);
  s.removeAllRanges();
  s.addRange(r);
}
/** Whether the caret is on the block's first (or last) line, so Up (or Down) leaves it. */
function onEdgeLine(el: HTMLElement, top: boolean): boolean {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return true;
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (!rect.height) return true;
  const box = el.getBoundingClientRect();
  const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
  return top ? rect.top - box.top < line * 0.75 : box.bottom - rect.bottom < line * 0.75;
}

/** Where a caret at `offset` sits in a textarea, measured with an invisible copy of it. */
function titleCaretRect(t: HTMLTextAreaElement, offset: number): DOMRect {
  const cs = getComputedStyle(t);
  const m = document.createElement('div');
  for (const k of ['font', 'letterSpacing', 'lineHeight', 'padding', 'border', 'boxSizing', 'whiteSpace', 'wordBreak', 'overflowWrap', 'textIndent'] as const) m.style[k] = cs[k];
  m.style.position = 'fixed';
  m.style.visibility = 'hidden';
  m.style.whiteSpace = 'pre-wrap';
  m.style.width = `${t.clientWidth}px`;
  const r = t.getBoundingClientRect();
  m.style.left = `${r.left}px`;
  m.style.top = `${r.top}px`;
  m.textContent = t.value.slice(0, offset);
  const mark = document.createElement('span');
  mark.textContent = '\u200b';
  m.appendChild(mark);
  document.body.appendChild(m);
  const out = mark.getBoundingClientRect();
  m.remove();
  return new DOMRect(out.left, out.top, 0, parseFloat(cs.lineHeight) || out.height);
}

/** Reads styled text out of the DOM (a block, or pasted HTML), keeping only the styles a page allows. */
function domRuns(node: Node, base: Omit<Run, 't'> = {}, out: Run[] = []): Run[] {
  for (const n of Array.from(node.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) {
      out.push({ ...base, t: (n as Text).data });
      continue;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const e = n as HTMLElement;
    const tag = e.nodeName.toUpperCase();
    if (SKIP.has(tag)) continue;
    if (tag === 'BR') {
      out.push({ ...base, t: '\n' });
      continue;
    }
    const m: Omit<Run, 't'> = { ...base };
    const st = e.style;
    const fw = st?.fontWeight ?? '';
    const deco = `${st?.textDecorationLine ?? ''} ${st?.textDecoration ?? ''}`;
    if (tag === 'B' || tag === 'STRONG') {
      if (!/^(normal|400|lighter)$/.test(fw)) m.b = true;
    } else if (fw === 'bold' || fw === 'bolder' || Number(fw) >= 700) m.b = true;
    else if (fw === 'normal' || fw === '400') delete m.b;
    if (tag === 'I' || tag === 'EM' || st?.fontStyle === 'italic') m.i = true;
    if (tag === 'U' || tag === 'INS' || deco.includes('underline')) m.u = true;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || deco.includes('line-through')) m.s = true;
    if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP' || tag === 'TT') m.c = true;
    if (tag === 'A') {
      const h = safeHref(e.getAttribute('href') ?? '');
      if (h) m.a = h;
    }
    const last = out[out.length - 1];
    if (BLOCKISH.test(tag) && last && !last.t.endsWith('\n')) out.push({ ...base, t: '\n' });
    if ((tag === 'TD' || tag === 'TH') && e.previousElementSibling) out.push({ ...base, t: ' ' });
    domRuns(e, m, out);
  }
  return out;
}
/** Whether a block's DOM holds anything but the allowed tags (Chromium sometimes adds styled spans). */
function isDirty(el: HTMLElement): boolean {
  for (const n of Array.from(el.querySelectorAll('*'))) {
    if (!RICH_TAGS.has(n.nodeName)) return true;
    for (const at of Array.from(n.attributes)) if (!(n.nodeName === 'A' && at.name === 'href')) return true;
  }
  return false;
}
/** Pasted HTML as one line of runs, with only the allowed styles. */
function pastedRuns(html: string): Run[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const runs = normRuns(domRuns(doc.body).map((r) => ({ ...r, t: r.t.replace(/[\s ]+/g, ' ') })));
  const t = runsText(runs);
  const a = t.length - t.trimStart().length;
  return sliceRuns(runs, a, t.trimEnd().length);
}
/** Applies **bold**-style markdown when its closing mark has just been typed before the caret. */
function inlineShortcut(runs: Run[], at: number): { runs: Run[]; at: number; mark: Mark } | null {
  const before = runsText(runs).slice(0, at);
  if (at > 1 && hasMark(runs, at - 1, at - 1, 'c')) return null;
  for (const [re, mark, k] of INLINE) {
    const m = re.exec(before);
    if (!m) continue;
    const inner = m[1]!;
    const start = at - inner.length - 2 * k;
    let r = cutRuns(runs, at - k, at);
    r = cutRuns(r, start, start + k);
    r = markRuns(r, start, start + inner.length, mark, true);
    return { runs: r, at: start + inner.length, mark };
  }
  return null;
}

const readUrl = (f: File) =>
  new Promise<string | null>((res) => {
    const r = new FileReader();
    r.onload = () => res(typeof r.result === 'string' ? r.result : null);
    r.onerror = () => res(null);
    r.readAsDataURL(f);
  });
/** A picture as a data URL. Big ones (over about 1.5 MB) shrink to 1600px wide JPEG; odd formats become PNG. */
async function imageSrc(file: File): Promise<string | null> {
  if (!file.type.startsWith('image/')) return null;
  const url = await readUrl(file);
  if (!url) return null;
  const plain = /^image\/(png|jpeg|gif)$/.test(file.type);
  const big = file.size > 1.5e6;
  if (plain && !big) return url;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1600 / (img.naturalWidth || 1));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    c.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    if (big) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL(big ? 'image/jpeg' : 'image/png', 0.85);
  } catch {
    return null;
  }
}
const imageFiles = (list: FileList | null | undefined) => Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));
const goodSrc = (src?: string) => !!src && /^data:image\//.test(src);

/** A table's rows, all the same width. */
function gridOf(b: Block): string[][] {
  const rows = b.rows?.length ? b.rows : [['']];
  const w = Math.max(1, ...rows.map((r) => r.length));
  return rows.map((r) => Array.from({ length: w }, (_, c) => r[c] ?? ''));
}
/** A block's text when it changes kind: code keeps plain text, everything else inline HTML. */
function convertText(from: BlockType, to: BlockType, text: string): string {
  if (from === 'code' && to !== 'code') return escapeHtml(text).replace(/\n/g, '<br>');
  if (from !== 'code' && to === 'code') return inlineText(text);
  return text;
}
const copyBlock = (b: Block): Block => ({ ...b, id: newBlock().id, ...(b.rows ? { rows: b.rows.map((r) => [...r]) } : {}) });

export function PageEditor({ page: given, onChange, onAsk, live }: { page: Page; onChange: (p: Page) => void; onAsk?: (blockId: string) => void; live?: PageLive }) {
  // Pages from before inline styles are plain text; read them as HTML from here on.
  const page = useMemo(() => migratePage(given), [given]);
  useEffect(() => {
    if (!given.rich) onChange(page);
  }, [given, page, onChange]);

  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const els = useRef(new Map<string, HTMLDivElement>());
  const figs = useRef(new Map<string, HTMLDivElement>());
  const cells = useRef(new Map<string, HTMLDivElement>());
  const pending = useRef<Caret | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const liveRef = useRef(live);
  liveRef.current = live;
  const peersEl = useRef<HTMLDivElement>(null);
  // The title box is React's: when someone else changes it, put the caret back where it was.
  const titleWas = useRef<{ value: string; start: number; end: number } | null>(null);
  if (title.current && document.activeElement === title.current && title.current.value !== page.title) {
    titleWas.current = { value: title.current.value, start: title.current.selectionStart ?? 0, end: title.current.selectionEnd ?? 0 };
  }
  const hist = useRef<{ past: Snap[]; future: Snap[] }>({ past: [], future: [] });
  const lastType = useRef<{ key: string; at: number } | null>(null);
  const lastCaret = useRef<Caret | null>(null);
  /** Styles to put on the next typed character (Ctrl+B with nothing selected, or leaving `code` after its shortcut). */
  const typing = useRef<{ id: string; at: number; set: Partial<Record<Mark, boolean>> } | null>(null);
  const fileFor = useRef<string | null>(null);

  const [menu, setMenu] = useState<{ id: string; q: string; i: number } | null>(null);
  const [tb, setTb] = useState<{ id: string; x: number; y: number; marks: Record<Mark, boolean>; turn: boolean } | null>(null);
  const [link, setLink] = useState<{ id: string; from: number; to: number; x: number; y: number; value: string; had: boolean; bad: boolean } | null>(null);
  const [bmenu, setBmenu] = useState<{ id: string; x: number; y: number; turn: boolean } | null>(null);
  const [cmenu, setCmenu] = useState<{ id: string; r: number; c: number; x: number; y: number } | null>(null);
  const [cellAt, setCellAt] = useState<{ id: string; r: number; c: number } | null>(null);
  const [drop, setDrop] = useState<number | null>(null);

  const idx = (id: string) => pageRef.current.blocks.findIndex((b) => b.id === id);

  /* ----- Where the caret is, and putting it back ----- */

  const caretNow = (): Caret | null => {
    const a = document.activeElement;
    if (!a) return null;
    if (a === title.current) return { id: TITLE, at: title.current.selectionStart ?? 0 };
    for (const [id, el] of els.current) {
      if (el !== a) continue;
      const s = getSel(el);
      return { id, at: s?.[0] ?? 'end', to: s?.[1] };
    }
    for (const [key, el] of cells.current) {
      if (el !== a) continue;
      const [id, r, c] = key.split('|');
      return { id: id!, at: getSel(el)?.[0] ?? 'end', cell: [Number(r), Number(c)] };
    }
    for (const [id, el] of figs.current) if (el === a) return { id, at: 0, figure: true };
    return null;
  };
  /** Puts the caret somewhere; false when that block isn't on screen yet. */
  const place = (p: Caret): boolean => {
    if (p.id === TITLE) {
      const t = title.current;
      if (!t) return false;
      t.focus();
      const n = typeof p.at === 'number' ? p.at : t.value.length;
      t.setSelectionRange(n, n);
      return true;
    }
    const b = pageRef.current.blocks.find((x) => x.id === p.id);
    if (!b || b.type === 'divider') return true;
    if (b.type === 'table') {
      const g = gridOf(b);
      const [r, c] = p.cell ?? (p.at === 'end' ? [g.length - 1, g[0]!.length - 1] : [0, 0]);
      const el = cells.current.get(`${b.id}|${Math.min(r, g.length - 1)}|${Math.min(c, g[0]!.length - 1)}`);
      if (!el) return false;
      const len = lenOf(el);
      setSel(el, p.at === 'end' ? len : Math.min(p.at, len));
      return true;
    }
    if (p.figure) {
      const f = figs.current.get(b.id);
      if (!f) return false;
      f.focus();
      return true;
    }
    const el = els.current.get(b.id);
    if (!el) return false;
    const len = lenOf(el);
    const at = p.at === 'end' ? len : Math.min(p.at, len);
    setSel(el, at, p.to !== undefined ? Math.min(Math.max(p.to, at), len) : at);
    return true;
  };
  /** Moves the caret now (nothing on the page changed). */
  const focus = (id: string, at: number | 'end', extra: Partial<Caret> = {}) => {
    const c = { id, at, ...extra };
    if (!place(c)) pending.current = c;
  };
  /** Moves the caret once the change being made is on screen. */
  const after = (id: string, at: number | 'end', extra: Partial<Caret> = {}) => {
    pending.current = { id, at, ...extra };
  };
  useLayoutEffect(() => {
    const p = pending.current;
    if (p && place(p)) pending.current = null;
  });

  // Grow the title box with its text.
  useLayoutEffect(() => {
    const t = title.current;
    if (!t) return;
    const was = titleWas.current;
    titleWas.current = null;
    if (was && document.activeElement === t) t.setSelectionRange(mapOffset(was.start, was.value, t.value), mapOffset(was.end, was.value, t.value));
    t.style.height = '0px';
    t.style.height = `${t.scrollHeight}px`;
  }, [page.title]);

  /* ----- Changes and undo ----- */

  /** Keeps the page as it was before a change: right away for edits, once per burst of typing. */
  const remember = (kind: Kind, key = '') => {
    const now = Date.now();
    if (kind === 'type') {
      const l = lastType.current;
      lastType.current = { key, at: now };
      if (l && l.key === key && now - l.at < 600) return;
    } else lastType.current = null;
    const h = hist.current;
    h.past.push({ blocks: pageRef.current.blocks, title: pageRef.current.title, caret: lastCaret.current });
    if (h.past.length > 300) h.past.shift();
    h.future = [];
  };
  const commit = (blocks: Block[], kind: Kind = 'struct', key = '', extra: Partial<Page> = {}) => {
    remember(kind, key);
    const next: Page = { ...pageRef.current, ...extra, blocks, updatedAt: Date.now() };
    pageRef.current = next;
    onChange(next);
  };
  const closeAll = () => {
    setMenu(null);
    setTb(null);
    setLink(null);
    setBmenu(null);
    setCmenu(null);
  };
  const travel = (back: boolean) => {
    // Shared: undo takes back your own edits only, never a teammate's.
    if (liveRef.current) {
      closeAll();
      return liveRef.current.onUndo(!back);
    }
    const h = hist.current;
    const s = (back ? h.past : h.future).pop();
    if (!s) return;
    const cur = pageRef.current;
    (back ? h.future : h.past).push({ blocks: cur.blocks, title: cur.title, caret: caretNow() });
    lastType.current = null;
    typing.current = null;
    closeAll();
    let target: Caret | null = back && s.caret && (s.caret.id === TITLE || s.blocks.some((b) => b.id === s.caret!.id)) ? s.caret : null;
    if (!target) {
      if (s.title !== cur.title) target = { id: TITLE, at: 'end' };
      else {
        let k = 0;
        while (k < s.blocks.length && s.blocks[k] === cur.blocks[k]) k++;
        const b = s.blocks[Math.min(k, s.blocks.length - 1)];
        if (b) target = { id: b.id, at: 'end' };
      }
    }
    pending.current = target;
    const next: Page = { ...cur, blocks: s.blocks, title: s.title, updatedAt: Date.now() };
    pageRef.current = next;
    onChange(next);
  };
  const travelRef = useRef(travel);
  travelRef.current = travel;

  // Undo from the Edit menu (the Mac) comes as an input event rather than a key.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onBefore = (e: InputEvent) => {
      if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') return;
      if ((e.target as Element | null)?.closest?.('.pe-link')) return;
      e.preventDefault();
      travelRef.current(e.inputType === 'historyUndo');
    };
    el.addEventListener('beforeinput', onBefore);
    return () => el.removeEventListener('beforeinput', onBefore);
  }, []);

  /* ----- Blocks ----- */

  const retype = (i: number, type: BlockType, html?: string, caret?: number) => {
    const blocks = [...pageRef.current.blocks];
    const b = blocks[i];
    if (!b) return;
    if (type === 'divider') {
      blocks[i] = { id: b.id, type: 'divider', text: '' };
      const nb = newBlock();
      if (!blocks[i + 1] || blocks[i + 1]!.type === 'divider') blocks.splice(i + 1, 0, nb);
      after((blocks[i + 1] ?? nb).id, 0);
      commit(blocks);
      return;
    }
    if (type === 'table') {
      const first = html ?? (b.type === 'code' ? b.text : inlineText(b.text));
      blocks[i] = { id: b.id, type: 'table', text: '', rows: [[first, '', ''], ['', '', ''], ['', '', '']] };
      if (!blocks[i + 1]) blocks.push(newBlock());
      after(b.id, 'end', { cell: [0, 0] });
      commit(blocks);
      return;
    }
    const nb: Block = { id: b.id, type, text: html ?? convertText(b.type, type, b.text) };
    if (type === 'todo') nb.done = b.done ?? false;
    if (isList(type) && isList(b.type) && b.indent) nb.indent = b.indent;
    blocks[i] = nb;
    after(b.id, caret ?? (html !== undefined ? 0 : 'end'));
    commit(blocks);
  };
  const setIndent = (i: number, n: number) => {
    const b = pageRef.current.blocks[i];
    if (!b) return;
    const v = Math.max(0, Math.min(MAX_INDENT, n));
    if (v === (b.indent ?? 0)) return;
    const blocks = [...pageRef.current.blocks];
    const nb: Block = { ...b, indent: v };
    if (!v) delete nb.indent;
    blocks[i] = nb;
    const el = els.current.get(b.id);
    const s = el ? getSel(el) : null;
    after(b.id, s?.[0] ?? 'end', s ? { to: s[1] } : {});
    commit(blocks);
  };
  const removeAt = (i: number) => {
    const blocks = [...pageRef.current.blocks];
    if (!blocks[i]) return;
    blocks.splice(i, 1);
    if (!blocks.length) blocks.push(newBlock());
    const near = blocks[Math.max(0, i - 1)]!;
    after(near.id, i > 0 ? 'end' : 0);
    commit(blocks);
  };
  const duplicate = (i: number) => {
    const b = pageRef.current.blocks[i];
    if (!b) return;
    const copy = copyBlock(b);
    const blocks = [...pageRef.current.blocks];
    blocks.splice(i + 1, 0, copy);
    after(copy.id, 'end');
    commit(blocks);
  };
  /** Moves a block to sit before position `to` (which counts the block itself). */
  const moveTo = (from: number, to: number) => {
    if (to === from || to === from + 1) return;
    const blocks = [...pageRef.current.blocks];
    const [b] = blocks.splice(from, 1);
    blocks.splice(to > from ? to - 1 : to, 0, b!);
    after(b!.id, 'end');
    commit(blocks);
  };
  const addImages = async (at: number, files: File[], replace?: string) => {
    const srcs = (await Promise.all(files.map(imageSrc))).filter((s): s is string => !!s);
    if (!srcs.length) return;
    const blocks = [...pageRef.current.blocks];
    const made = srcs.map((src) => ({ ...newBlock('image'), src }));
    let k = Math.max(0, Math.min(at, blocks.length));
    if (replace) {
      const j = blocks.findIndex((b) => b.id === replace);
      const t = blocks[j];
      if (t && t.type === 'p' && !inlineText(t.text).trim()) {
        blocks.splice(j, 1);
        k = j;
      } else k = j >= 0 ? j + 1 : blocks.length;
    }
    blocks.splice(k, 0, ...made);
    if (!blocks[k + made.length]) blocks.push(newBlock());
    after(blocks[k + made.length]!.id, 0);
    commit(blocks);
  };
  const pickImage = (id: string) => {
    fileFor.current = id;
    const f = fileInput.current;
    if (!f) return;
    f.value = '';
    f.click();
  };

  /* ----- Typing ----- */

  const activeText = (): { i: number; b: Block; el: HTMLDivElement } | null => {
    const a = document.activeElement;
    for (const [id, el] of els.current) {
      if (el !== a) continue;
      const i = idx(id);
      return i >= 0 ? { i, b: pageRef.current.blocks[i]!, el } : null;
    }
    return null;
  };
  /** Writes new runs into a block, keeps the selection where it was, and saves. */
  const write = (i: number, el: HTMLDivElement, runs: Run[], from: number, to = from) => {
    const html = runsToHtml(runs);
    el.innerHTML = html;
    setSel(el, from, to);
    const blocks = [...pageRef.current.blocks];
    blocks[i] = { ...blocks[i]!, text: html };
    commit(blocks);
  };
  const toggle = (mark: Mark) => {
    const t = activeText();
    if (!t || t.b.type === 'code') return;
    const s = getSel(t.el);
    if (!s) return;
    const runs = domRuns(t.el);
    if (s[0] === s[1]) {
      // Nothing selected: the next characters typed get (or lose) the style.
      const prev = typing.current?.id === t.b.id && typing.current.at === s[0] ? typing.current.set : {};
      const cur = prev[mark] ?? hasMark(runs, s[0], s[0], mark);
      typing.current = { id: t.b.id, at: s[0], set: { ...prev, [mark]: !cur } };
      return;
    }
    write(t.i, t.el, markRuns(runs, s[0], s[1], mark, !hasMark(runs, s[0], s[1], mark)), s[0], s[1]);
  };
  const openLink = () => {
    const t = activeText();
    const box = root.current?.getBoundingClientRect();
    if (!t || t.b.type === 'code' || !box) return;
    const s = getSel(t.el);
    if (!s) return;
    const around = linkAround(domRuns(t.el), s[0], s[1]);
    const sel = window.getSelection();
    const rect = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : t.el.getBoundingClientRect();
    const r = rect.height ? rect : t.el.getBoundingClientRect();
    setTb(null);
    setLink({
      id: t.b.id,
      from: s[0] === s[1] && around ? around.from : s[0],
      to: s[0] === s[1] && around ? around.to : s[1],
      x: Math.max(0, Math.min(box.width - 320, r.left - box.left)),
      y: r.bottom - box.top + 8,
      value: around?.href ?? '',
      had: !!around,
      bad: false,
    });
  };
  const applyLink = (value: string) => {
    const l = link;
    if (!l) return;
    const i = idx(l.id);
    const el = els.current.get(l.id);
    if (i < 0 || !el) return setLink(null);
    let runs = domRuns(el);
    const v = value.trim();
    if (!v) {
      setLink(null);
      if (l.from === l.to) return focus(l.id, l.from);
      return write(i, el, markRuns(runs, l.from, l.to, 'a', false), l.to);
    }
    const href = safeHref(v);
    if (!href) return setLink({ ...l, value, bad: true });
    setLink(null);
    if (l.from === l.to) {
      runs = insertRuns(runs, l.from, [{ t: v, a: href }]);
      return write(i, el, runs, l.from + v.length);
    }
    write(i, el, markRuns(runs, l.from, l.to, 'a', href), l.to);
  };

  const onInput = (i: number, el: HTMLDivElement, ev: Event) => {
    const b = pageRef.current.blocks[i];
    if (!b) return;
    const ie = ev as InputEvent;
    if (b.type === 'code') {
      const blocks = [...pageRef.current.blocks];
      blocks[i] = { ...b, text: el.textContent ?? '' };
      return commit(blocks, 'type', b.id);
    }
    let runs = normRuns(domRuns(el));
    let sel = getSel(el);
    let dirty = false;
    const tp = typing.current;
    typing.current = null;
    const typed = ie.inputType === 'insertText' && !!sel && sel[0] === sel[1];
    if (tp && tp.id === b.id && typed && sel![0] - (ie.data?.length ?? 0) === tp.at) {
      for (const [m, on] of Object.entries(tp.set) as [Mark, boolean][]) runs = markRuns(runs, tp.at, sel![0], m, on);
      dirty = true;
    }
    if (typed && /[*_`~]$/.test(ie.data ?? '')) {
      const hit = inlineShortcut(runs, sel![0]);
      if (hit) {
        runs = hit.runs;
        sel = [hit.at, hit.at];
        typing.current = { id: b.id, at: hit.at, set: { [hit.mark]: false } };
        dirty = true;
      }
    }
    const text = runsText(runs);
    if (b.type !== 'image') {
      for (const [re, type] of SHORTCUTS) {
        const m = re.exec(text);
        if (m && b.type !== type) return retype(i, type, runsToHtml(sliceRuns(runs, m[0].length)), Math.max(0, (sel?.[0] ?? 0) - m[0].length));
      }
      if (text === '```') return retype(i, 'code', '');
      if (text === '---') return retype(i, 'divider');
      if (text.startsWith('/') && !/\s/.test(text)) setMenu({ id: b.id, q: text.slice(1).toLowerCase(), i: 0 });
      else if (menu) setMenu(null);
    }
    if (text === '' || text === '\n') {
      runs = [];
      if (el.innerHTML !== '') {
        el.innerHTML = '';
        setSel(el, 0);
      }
    } else if (dirty || isDirty(el)) {
      el.innerHTML = runsToHtml(runs);
      if (sel) setSel(el, sel[0], sel[1]);
    }
    const blocks = [...pageRef.current.blocks];
    blocks[i] = { ...b, text: runsToHtml(runs) };
    commit(blocks, 'type', b.id);
  };

  const options = menu
    ? [...(onAsk ? [ASK_KIND] : []), ...KINDS].filter((k) => !menu.q || k.label.toLowerCase().includes(menu.q) || k.type.startsWith(menu.q) || (k === ASK_KIND && /^(ai|wr|dr|te|pr)/.test(menu.q)))
    : [];
  const pick = (i: number, type: BlockType) => {
    setMenu(null);
    const b = pageRef.current.blocks[i];
    if (!b) return;
    if (type === ASK_KIND.type) {
      retype(i, b.type === 'p' ? 'p' : b.type, '');
      return onAsk?.(b.id);
    }
    if (type === 'image') {
      retype(i, 'p', '');
      return pickImage(b.id);
    }
    retype(i, type, type === 'divider' ? undefined : '');
  };

  /** Up or Down out of a block, into the one above or below. */
  const leave = (i: number, up: boolean): boolean => {
    const blocks = pageRef.current.blocks;
    let j = up ? i - 1 : i + 1;
    while (j >= 0 && j < blocks.length && blocks[j]!.type === 'divider') j += up ? -1 : 1;
    const t = blocks[j];
    if (!t) {
      if (up) title.current?.focus();
      return up;
    }
    if (t.type === 'image') focus(t.id, up ? 'end' : 0, up ? {} : { figure: goodSrc(t.src) });
    else if (t.type === 'table') {
      const g = gridOf(t);
      focus(t.id, up ? 'end' : 0, { cell: up ? [g.length - 1, 0] : [0, 0] });
    } else focus(t.id, up ? 'end' : 0);
    return true;
  };

  const onKey = (i: number, e: KeyboardEvent<HTMLDivElement>) => {
    const blocks = pageRef.current.blocks;
    const b = blocks[i]!;
    const el = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (/^(Arrow|Home|End|Page|Enter|Backspace|Delete|Tab|Escape)/.test(e.key)) typing.current = null;

    if (menu && menu.id === b.id) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = options.length || 1;
        return setMenu({ ...menu, i: (menu.i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n });
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const o = options[menu.i];
        return o ? pick(i, o.type) : setMenu(null);
      }
      if (e.key === 'Escape') return setMenu(null);
    }

    if (mod && !e.altKey && b.type !== 'code') {
      const fmt: Record<string, Mark> = { b: 'b', i: 'i', u: 'u', e: 'c' };
      if (!e.shiftKey && fmt[k]) {
        e.preventDefault();
        return toggle(fmt[k]!);
      }
      if (e.shiftKey && k === 'x') {
        e.preventDefault();
        return toggle('s');
      }
      if (!e.shiftKey && k === 'k') {
        // The app's own Ctrl+K (search) shouldn't open as well.
        e.preventDefault();
        e.stopPropagation();
        return openLink();
      }
    }
    if (mod && e.altKey && /^[0-6]$/.test(e.key) && b.type !== 'image') {
      e.preventDefault();
      return retype(i, (['p', 'h1', 'h2', 'h3', 'todo', 'li', 'ol'] as BlockType[])[Number(e.key)]!);
    }
    if (mod && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const j = e.key === 'ArrowUp' ? i - 1 : i + 1;
      if (j < 0 || j >= blocks.length) return;
      const next = [...blocks];
      [next[i], next[j]] = [next[j]!, next[i]!];
      after(b.id, getSel(el)?.[0] ?? 'end');
      return commit(next);
    }
    if (mod && e.key === 'Enter' && b.type === 'todo') {
      e.preventDefault();
      const next = [...blocks];
      next[i] = { ...b, done: !b.done };
      return commit(next);
    }
    if (mod && e.shiftKey && k === 'd') {
      e.preventDefault();
      return duplicate(i);
    }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault();
      if (isList(b.type)) setIndent(i, (b.indent ?? 0) + (e.shiftKey ? -1 : 1));
      else if (b.type === 'code' && !e.shiftKey) document.execCommand('insertText', false, '  ');
      return;
    }

    if (b.type === 'image') {
      // A caption is one line; Enter starts writing below the picture.
      const s = getSel(el);
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const nb = newBlock();
        const next = [...blocks];
        next.splice(i + 1, 0, nb);
        after(nb.id, 0);
        return commit(next);
      }
      if (e.key === 'Backspace' && s && s[0] === 0 && s[1] === 0) {
        e.preventDefault();
        if (!lenOf(el)) return removeAt(i);
        return focus(b.id, 0, { figure: goodSrc(b.src) });
      }
      if (e.key === 'ArrowUp' && onEdgeLine(el, true)) {
        e.preventDefault();
        if (goodSrc(b.src)) return focus(b.id, 0, { figure: true });
        return void leave(i, true);
      }
      if (e.key === 'ArrowDown' && onEdgeLine(el, false)) {
        if (leave(i, false)) e.preventDefault();
      }
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && !mod && b.type !== 'code') {
      e.preventDefault();
      const runs = domRuns(el);
      const text = runsText(runs);
      if (isList(b.type) && !text.trim()) {
        if (b.indent) return setIndent(i, b.indent - 1);
        return retype(i, 'p');
      }
      const [a, z] = getSel(el) ?? [text.length, text.length];
      const rest = cutRuns(runs, a, z);
      const head = sliceRuns(rest, 0, a);
      const tail = sliceRuns(rest, a);
      const kind: BlockType = isList(b.type) ? b.type : 'p';
      const fresh = (html: string): Block => ({ ...newBlock(kind, html), ...(isList(kind) && b.indent ? { indent: b.indent } : {}), ...(kind === 'todo' ? { done: false } : {}) });
      const next = [...blocks];
      if (a === 0 && runsText(tail).trim() && b.type !== 'p') {
        // Enter at the very start of a heading or item opens a line above and leaves this one be.
        next.splice(i, 0, fresh(''));
        after(b.id, 0);
        return commit(next);
      }
      const nb = fresh(runsToHtml(tail));
      el.innerHTML = runsToHtml(head);
      next[i] = { ...b, text: runsToHtml(head) };
      next.splice(i + 1, 0, nb);
      after(nb.id, 0);
      return commit(next);
    }
    if (e.key === 'Enter' && b.type === 'code' && mod) {
      e.preventDefault();
      const nb = newBlock();
      const next = [...blocks];
      next.splice(i + 1, 0, nb);
      after(nb.id, 0);
      return commit(next);
    }
    if (e.key === 'Backspace' && !mod) {
      const s = getSel(el);
      if (!s || s[0] !== 0 || s[1] !== 0) return;
      if (b.type !== 'p') {
        e.preventDefault();
        if (isList(b.type) && b.indent) return setIndent(i, b.indent - 1);
        return retype(i, 'p');
      }
      if (i === 0) return;
      e.preventDefault();
      const prev = blocks[i - 1]!;
      const next = [...blocks];
      if (prev.type === 'divider') {
        next.splice(i - 1, 1);
        after(b.id, 0);
        return commit(next);
      }
      if (prev.type === 'image' || prev.type === 'table') {
        if (!lenOf(el)) {
          next.splice(i, 1);
          commit(next);
        }
        if (prev.type === 'image') return after(prev.id, 'end', { figure: goodSrc(prev.src) });
        return after(prev.id, 'end');
      }
      let join: number;
      if (prev.type === 'code') {
        join = prev.text.length;
        next[i - 1] = { ...prev, text: prev.text + runsText(domRuns(el)) };
      } else {
        const pr = parseInline(prev.text);
        join = runsText(pr).length;
        next[i - 1] = { ...prev, text: runsToHtml([...pr, ...domRuns(el)]) };
      }
      next.splice(i, 1);
      after(prev.id, join);
      return commit(next);
    }
    if (e.key === 'Delete' && !mod) {
      const s = getSel(el);
      const len = lenOf(el);
      const nx = blocks[i + 1];
      if (!s || s[0] !== len || s[1] !== len || !nx || nx.type === 'image' || nx.type === 'table') return;
      e.preventDefault();
      const next = [...blocks];
      next.splice(i + 1, 1);
      if (nx.type !== 'divider') {
        if (b.type === 'code') next[i] = { ...b, text: b.text + (nx.type === 'code' ? nx.text : inlineText(nx.text)) };
        else next[i] = { ...b, text: runsToHtml([...domRuns(el), ...(nx.type === 'code' ? [{ t: nx.text }] : parseInline(nx.text))]) };
      }
      after(b.id, len);
      return commit(next);
    }
    if (e.key === 'ArrowUp' && !e.shiftKey && onEdgeLine(el, true)) {
      if (leave(i, true)) e.preventDefault();
      return;
    }
    if (e.key === 'ArrowDown' && !e.shiftKey && onEdgeLine(el, false)) {
      if (leave(i, false)) e.preventDefault();
    }
  };

  // Pasting: pictures become image blocks, several lines become several blocks (read as markdown),
  // and one line of HTML keeps only bold, italic, underline, strike, code and links.
  const onPaste = (i: number, e: ClipboardEvent<HTMLDivElement>) => {
    const b = pageRef.current.blocks[i];
    if (!b) return;
    const files = imageFiles(e.clipboardData.files);
    const text = e.clipboardData.getData('text/plain');
    const html = e.clipboardData.getData('text/html');
    if (files.length && !text.trim()) {
      e.preventDefault();
      void addImages(i + 1, files, b.type === 'p' && !inlineText(b.text).trim() ? b.id : undefined);
      return;
    }
    if (b.type === 'code') return;
    e.preventDefault();
    const el = e.currentTarget;
    const runs0 = domRuns(el);
    const [a, z] = getSel(el) ?? [runsText(runs0).length, runsText(runs0).length];
    const runs = cutRuns(runs0, a, z);
    const clean = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (clean.includes('\n') && b.type !== 'image') {
      const made = markdownBlocks(clean);
      const textual = (x?: Block) => !!x && x.type !== 'code' && x.type !== 'table' && x.type !== 'divider';
      const head = sliceRuns(runs, 0, a);
      const tail = sliceRuns(runs, a);
      const next = [...pageRef.current.blocks];
      // The first line joins the block being pasted into (or gives an empty paragraph its kind).
      const first = textual(made[0]) ? made.shift()! : null;
      const empty = !runsText(head).trim() && !runsText(tail).trim();
      next[i] = first && empty && b.type === 'p' ? { ...first, id: b.id } : { ...b, text: runsToHtml([...head, ...(first ? parseInline(first.text) : [])]) };
      el.innerHTML = next[i]!.text;
      const last = made[made.length - 1];
      let caretAt: Caret;
      if (textual(last)) {
        const lr = parseInline(last!.text);
        made[made.length - 1] = { ...last!, text: runsToHtml([...lr, ...tail]) };
        caretAt = { id: last!.id, at: runsText(lr).length };
      } else if (last) {
        const nb = newBlock('p', runsToHtml(tail));
        made.push(nb);
        caretAt = { id: nb.id, at: 0 };
      } else {
        const cur = parseInline(next[i]!.text);
        next[i] = { ...next[i]!, text: runsToHtml([...cur, ...tail]) };
        caretAt = { id: b.id, at: runsText(cur).length };
      }
      next.splice(i + 1, 0, ...made);
      pending.current = caretAt;
      commit(next);
      return;
    }
    let add: Run[] = html ? pastedRuns(html) : [];
    if (!runsText(add).trim()) add = [{ t: clean.replace(/\n/g, ' ') }];
    if (b.type === 'image') add = add.map((r) => ({ ...r, t: r.t.replace(/\n/g, ' ') }));
    write(i, el, insertRuns(runs, a, add), a + runsText(add).length);
  };

  /* ----- Pictures ----- */

  const onFigKey = (i: number, e: KeyboardEvent<HTMLDivElement>) => {
    const b = pageRef.current.blocks[i];
    if (!b) return;
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      return removeAt(i);
    }
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      return focus(b.id, 'end');
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      leave(i, true);
    }
  };

  /* ----- Tables ----- */

  const setRows = (i: number, rows: string[][], kind: Kind = 'struct', key = '') => {
    const blocks = [...pageRef.current.blocks];
    const b = blocks[i];
    if (!b) return;
    blocks[i] = { ...b, rows };
    commit(blocks, kind, key);
  };
  const tableOp = (i: number, op: 'rowAbove' | 'rowBelow' | 'colLeft' | 'colRight' | 'delRow' | 'delCol' | 'delTable', r: number, c: number) => {
    const b = pageRef.current.blocks[i];
    if (!b) return;
    setCmenu(null);
    const g = gridOf(b).map((row) => [...row]);
    const w = g[0]!.length;
    if (op === 'delTable' || (op === 'delRow' && g.length === 1) || (op === 'delCol' && w === 1)) return removeAt(i);
    if (op === 'rowAbove' || op === 'rowBelow') {
      const at = op === 'rowAbove' ? r : r + 1;
      g.splice(at, 0, Array(w).fill(''));
      after(b.id, 0, { cell: [at, c] });
    } else if (op === 'colLeft' || op === 'colRight') {
      const at = op === 'colLeft' ? c : c + 1;
      g.forEach((row) => row.splice(at, 0, ''));
      after(b.id, 0, { cell: [r, at] });
    } else if (op === 'delRow') {
      g.splice(r, 1);
      after(b.id, 'end', { cell: [Math.min(r, g.length - 1), c] });
    } else {
      g.forEach((row) => row.splice(c, 1));
      after(b.id, 'end', { cell: [r, Math.min(c, w - 2)] });
    }
    setRows(i, g);
  };
  const onCellKey = (i: number, r: number, c: number, e: KeyboardEvent<HTMLDivElement>) => {
    const b = pageRef.current.blocks[i];
    if (!b) return;
    const g = gridOf(b);
    const R = g.length;
    const C = g[0]!.length;
    const mod = e.ctrlKey || e.metaKey;
    const el = e.currentTarget;
    const go = (rr: number, cc: number, at: number | 'end' = 'end') => focus(b.id, at, { cell: [rr, cc] });
    if (e.key === 'Tab' && !mod) {
      e.preventDefault();
      if (!e.shiftKey) {
        if (c < C - 1) go(r, c + 1);
        else if (r < R - 1) go(r + 1, 0);
        else tableOp(i, 'rowBelow', r, 0);
      } else if (c > 0) go(r, c - 1);
      else if (r > 0) go(r - 1, C - 1);
      return;
    }
    if (e.key === 'Enter' && mod) {
      e.preventDefault();
      const nb = newBlock();
      const next = [...pageRef.current.blocks];
      next.splice(i + 1, 0, nb);
      after(nb.id, 0);
      return commit(next);
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (r < R - 1) go(r + 1, c);
      else tableOp(i, 'rowBelow', r, c);
      return;
    }
    if (e.key === 'ArrowUp' && !e.shiftKey && onEdgeLine(el, true)) {
      e.preventDefault();
      if (r > 0) go(r - 1, c);
      else leave(i, true);
      return;
    }
    if (e.key === 'ArrowDown' && !e.shiftKey && onEdgeLine(el, false)) {
      e.preventDefault();
      if (r < R - 1) go(r + 1, c, 0);
      else if (!leave(i, false)) {
        const nb = newBlock();
        after(nb.id, 0);
        commit([...pageRef.current.blocks, nb]);
      }
      return;
    }
    if (e.key === 'Backspace' && r === 0 && c === 0 && g.every((row) => row.every((x) => !x)) && !lenOf(el)) {
      // Backspace in an empty table takes it away.
      e.preventDefault();
      const blocks = [...pageRef.current.blocks];
      blocks[i] = newBlock();
      after(blocks[i]!.id, 0);
      commit(blocks);
    }
  };
  const onCellInput = (i: number, r: number, c: number, el: HTMLDivElement) => {
    const b = pageRef.current.blocks[i];
    if (!b) return;
    const g = gridOf(b).map((row) => [...row]);
    if (!g[r]) return;
    g[r]![c] = (el.textContent ?? '').replace(/\n$/, '');
    setRows(i, g, 'type', `${b.id}|${r}|${c}`);
  };

  /* ----- The block handle: drag to move, click for a menu ----- */

  const rows = () => Array.from(root.current?.querySelectorAll<HTMLElement>(':scope > .pe-row') ?? []);
  const dropIndex = (y: number) => {
    const list = rows();
    for (let k = 0; k < list.length; k++) {
      const r = list[k]!.getBoundingClientRect();
      if (y < r.top + r.height / 2) return k;
    }
    return list.length;
  };
  const dropTop = (k: number) => {
    const list = rows();
    const box = root.current!.getBoundingClientRect();
    if (!list.length) return 0;
    const r = k < list.length ? list[k]!.getBoundingClientRect() : list[list.length - 1]!.getBoundingClientRect();
    return (k < list.length ? r.top : r.bottom) - box.top - 1;
  };
  const onGrip = (i: number, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const grip = e.currentTarget;
    const id = pageRef.current.blocks[i]?.id;
    if (!id) return;
    const startY = e.clientY;
    let moved = false;
    let target = i;
    const scroller = root.current?.parentElement;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - startY) < 4) return;
      if (!moved) closeAll();
      moved = true;
      target = dropIndex(ev.clientY);
      setDrop(dropTop(target));
      if (scroller) {
        const sb = scroller.getBoundingClientRect();
        if (ev.clientY < sb.top + 40) scroller.scrollTop -= 14;
        else if (ev.clientY > sb.bottom - 40) scroller.scrollTop += 14;
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('pe-dragging');
      setDrop(null);
      const from = idx(id);
      if (moved) return from >= 0 ? moveTo(from, target) : undefined;
      const box = root.current!.getBoundingClientRect();
      const g = grip.getBoundingClientRect();
      setBmenu({ id, x: g.left - box.left, y: g.bottom - box.top + 4, turn: false });
    };
    document.body.classList.add('pe-dragging');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // Menus close on a click elsewhere or Escape.
  useEffect(() => {
    if (!bmenu && !cmenu) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.('.pe-menu')) {
        setBmenu(null);
        setCmenu(null);
      }
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setBmenu(null);
      setCmenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [bmenu, cmenu]);

  /* ----- Teammates' cursors (a live page) ----- */

  /** Tells the others where this caret or selection is. */
  const reportCaret = () => {
    const lv = liveRef.current;
    if (!lv) return;
    const t = title.current;
    if (t && document.activeElement === t) return lv.onCaret({ block: TITLE, from: t.selectionStart ?? 0, to: t.selectionEnd ?? 0 });
    const c = caretNow();
    if (!c || c.figure) return lv.onCaret(c ? { block: c.id, from: 0, to: 0 } : null);
    const el = c.cell ? cells.current.get(`${c.id}|${c.cell[0]}|${c.cell[1]}`) : els.current.get(c.id);
    const len = el ? lenOf(el) : 0;
    const from = c.at === 'end' ? len : c.at;
    lv.onCaret({ block: c.id, from, to: c.to ?? from, ...(c.cell ? { cell: c.cell } : {}) });
  };
  const reportRef = useRef(reportCaret);
  reportRef.current = reportCaret;

  // Others' carets and selections, drawn over the page after every change (and when it resizes).
  const drawPeers = () => {
    const layer = peersEl.current;
    const box = root.current?.getBoundingClientRect();
    if (!layer || !box) return;
    layer.replaceChildren();
    const now = Date.now();
    let soonest = Infinity;
    for (const p of liveRef.current?.peers ?? []) {
      let rects: DOMRect[] = [];
      let caret: DOMRect | null = null;
      if (p.block === TITLE) {
        const t = title.current;
        if (!t) continue;
        caret = titleCaretRect(t, p.to);
      } else {
        const el = p.cell ? cells.current.get(`${p.block}|${p.cell[0]}|${p.cell[1]}`) : els.current.get(p.block);
        if (!el) {
          const fig = figs.current.get(p.block) ?? root.current?.querySelector<HTMLElement>(`[data-bid="${CSS.escape(p.block)}"]`);
          if (fig) {
            const r = fig.getBoundingClientRect();
            caret = new DOMRect(r.left, r.top, 0, Math.min(r.height, 24));
          }
        } else {
          const len = lenOf(el);
          const range = document.createRange();
          const [a, ao] = pointAt(el, Math.min(p.from, len));
          const [z, zo] = pointAt(el, Math.min(p.to, len));
          try {
            if (p.to > p.from) {
              range.setStart(a, ao);
              range.setEnd(z, zo);
              rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5);
            }
            range.setStart(z, zo);
            range.collapse(true);
            caret = range.getClientRects()[0] ?? null;
          } catch {
            caret = null;
          }
          if (!caret || (!caret.height && !caret.width && !caret.left)) {
            const r = el.getBoundingClientRect();
            const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
            caret = new DOMRect(r.left + (len ? r.width : 0), r.top, 0, line);
          }
        }
      }
      for (const r of rects) {
        const d = document.createElement('div');
        d.className = 'pe-peer-sel';
        d.style.cssText = `left:${r.left - box.left}px;top:${r.top - box.top}px;width:${r.width}px;height:${r.height}px;background:${p.color}2e`;
        layer.appendChild(d);
      }
      if (!caret) continue;
      const c = document.createElement('div');
      const quiet = now - p.moved > 3500;
      if (!quiet) soonest = Math.min(soonest, p.moved + 3500 - now);
      c.className = `pe-peer-caret${quiet ? ' quiet' : ''}`;
      c.style.cssText = `left:${caret.left - box.left - 1}px;top:${caret.top - box.top}px;height:${Math.max(16, caret.height)}px;--peer:${p.color}`;
      const flag = document.createElement('span');
      flag.className = 'pe-peer-flag';
      flag.textContent = p.name;
      c.appendChild(flag);
      layer.appendChild(c);
    }
    if (soonest < Infinity) {
      clearTimeout(quietTimer.current);
      quietTimer.current = setTimeout(() => drawRef.current(), soonest + 20);
    }
  };
  const quietTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drawRef = useRef(drawPeers);
  drawRef.current = drawPeers;
  useLayoutEffect(() => drawRef.current());
  useEffect(() => {
    const el = root.current;
    if (!el || !live) return;
    const ro = new ResizeObserver(() => drawRef.current());
    ro.observe(el);
    return () => {
      ro.disconnect();
      clearTimeout(quietTimer.current);
    };
  }, [!!live]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- The toolbar over selected text ----- */

  useEffect(() => {
    let down = false;
    const check = () => {
      lastCaret.current = caretNow() ?? lastCaret.current;
      reportRef.current();
      if (down) return;
      const s = window.getSelection();
      const t = activeText();
      const box = root.current?.getBoundingClientRect();
      if (!s || s.isCollapsed || !s.rangeCount || !t || t.b.type === 'code' || !box) return setTb(null);
      const sel = getSel(t.el);
      if (!sel || sel[0] === sel[1]) return setTb(null);
      const runs = domRuns(t.el);
      const marks = { b: false, i: false, u: false, s: false, c: false, a: false };
      for (const m of Object.keys(marks) as Mark[]) marks[m] = hasMark(runs, sel[0], sel[1], m);
      const r = s.getRangeAt(0).getBoundingClientRect();
      const x = Math.max(170, Math.min(box.width - 170, r.left + r.width / 2 - box.left));
      setTb((prev) => ({ id: t.b.id, x, y: r.top - box.top, marks, turn: prev?.id === t.b.id ? prev.turn : false }));
    };
    const onDown = (e: MouseEvent) => {
      if (root.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.pe-toolbar, .pe-link')) down = true;
    };
    const onUp = () => {
      if (!down) return;
      down = false;
      setTimeout(check, 0);
    };
    document.addEventListener('selectionchange', check);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    return () => {
      document.removeEventListener('selectionchange', check);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Drawing the page ----- */

  const blocks = page.blocks;
  const nums = useMemo(() => listNumbers(blocks), [blocks]);
  const words = useMemo(() => pageWords(page), [page]);
  const tbBlock = tb ? blocks.find((b) => b.id === tb.id) : undefined;
  const bmBlock = bmenu ? blocks.find((b) => b.id === bmenu.id) : undefined;

  const grip = (i: number) => (
    <button type="button" className="pe-grip" tabIndex={-1} contentEditable={false} aria-label="Drag to move, click for options" title="Drag to move, click for options" onPointerDown={(e) => onGrip(i, e)}>
      <GripVertical size={14} strokeWidth={1.8} />
    </button>
  );
  const onTextClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const a = (e.target as Element).closest?.('a');
    if (!a || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const h = a.getAttribute('href') ?? '';
    if (/^https:\/\//i.test(h)) window.tentey.open(h);
  };

  return (
    <div
      ref={root}
      className="page-ed pe-root"
      onKeyDownCapture={(e) => {
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();
        if (!mod || e.altKey || (k !== 'z' && k !== 'y')) return;
        if ((e.target as Element).closest?.('.pe-link')) return;
        e.preventDefault();
        e.stopPropagation();
        travel(k === 'z' && !e.shiftKey);
      }}
      onMouseDown={(e) => {
        typing.current = null;
        // A click below the last block lands in it (or a new one).
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'p' && !last.text) return focus(last.id, 0);
        const nb = newBlock();
        after(nb.id, 0);
        commit([...blocks, nb]);
      }}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDrop(dropTop(dropIndex(e.clientY)));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
      }}
      onDrop={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        setDrop(null);
        const files = imageFiles(e.dataTransfer.files);
        if (files.length) void addImages(dropIndex(e.clientY), files);
      }}
    >
      <textarea
        ref={title}
        className="page-title"
        rows={1}
        placeholder="Untitled"
        value={page.title}
        onChange={(e) => commit(pageRef.current.blocks, 'type', TITLE, { title: e.target.value.replace(/\n/g, '') })}
        onSelect={() => reportRef.current()}
        onKeyUp={() => reportRef.current()}
        onBlur={() => liveRef.current?.onCaret(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'ArrowDown' && (e.currentTarget.selectionStart ?? 0) >= page.title.length)) {
            e.preventDefault();
            const first = blocks[0];
            if (first) leave(-1, false);
          }
        }}
      />
      {blocks.map((b, i) => {
        const lv = isList(b.type) ? Math.max(0, Math.min(MAX_INDENT, b.indent ?? 0)) : 0;
        const cls = `blk-row pe-row t-${b.type}${b.done ? ' is-done' : ''}${lv % 3 ? ` lv-${lv % 3}` : ''}`;
        const style = lv ? { marginLeft: lv * 26 } : undefined;
        if (b.type === 'divider')
          return (
            <div key={b.id} data-bid={b.id} className={cls} contentEditable={false}>
              {grip(i)}
              <hr />
            </div>
          );
        if (b.type === 'table') {
          const g = gridOf(b);
          return (
            <div key={b.id} data-bid={b.id} className={cls}>
              {grip(i)}
              <div className="pe-table-wrap">
                <table className="pe-table">
                  <tbody>
                    {g.map((row, r) => (
                      <tr key={r}>
                        {row.map((v, c) => {
                          const on = cellAt?.id === b.id && cellAt.r === r && cellAt.c === c;
                          return (
                            <td key={c} className={`${r === 0 ? 'pe-th' : ''}${on ? ' on' : ''}`}>
                              <Cell
                                value={v}
                                register={(el) => (el ? cells.current.set(`${b.id}|${r}|${c}`, el) : cells.current.delete(`${b.id}|${r}|${c}`))}
                                onInput={(el) => onCellInput(i, r, c, el)}
                                onKeyDown={(e) => onCellKey(i, r, c, e)}
                                onFocus={() => setCellAt({ id: b.id, r, c })}
                                onBlur={() => setCellAt((x) => (x?.id === b.id && x.r === r && x.c === c ? null : x))}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  const box = root.current!.getBoundingClientRect();
                                  setCmenu({ id: b.id, r, c, x: e.clientX - box.left, y: e.clientY - box.top });
                                }}
                              />
                              {on && (
                                <button
                                  type="button"
                                  className="pe-cell-btn"
                                  tabIndex={-1}
                                  aria-label="Row and column options"
                                  title="Row and column options"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    const box = root.current!.getBoundingClientRect();
                                    const rb = e.currentTarget.getBoundingClientRect();
                                    setCmenu({ id: b.id, r, c, x: rb.left - box.left, y: rb.bottom - box.top + 4 });
                                  }}
                                >
                                  <Ellipsis size={14} strokeWidth={2} />
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button type="button" className="pe-add-col" tabIndex={-1} aria-label="Add a column" title="Add a column" onClick={() => tableOp(i, 'colRight', 0, g[0]!.length - 1)}>
                  <Plus size={13} strokeWidth={2} />
                </button>
                <button type="button" className="pe-add-row" tabIndex={-1} aria-label="Add a row" title="Add a row" onClick={() => tableOp(i, 'rowBelow', g.length - 1, 0)}>
                  <Plus size={13} strokeWidth={2} />
                </button>
              </div>
            </div>
          );
        }
        return (
          <div key={b.id} data-bid={b.id} className={cls} style={style} data-n={b.type === 'ol' ? olLabel(nums[i] || 1, lv) : undefined}>
            {grip(i)}
            {b.type === 'todo' && (
              <button
                type="button"
                className={`blk-check ${b.done ? 'on' : ''}`}
                aria-label={b.done ? 'Mark not done' : 'Mark done'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = [...pageRef.current.blocks];
                  next[i] = { ...b, done: !b.done };
                  commit(next);
                }}
              >
                {b.done && (
                  <svg viewBox="0 0 12 12" width="10" height="10">
                    <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            )}
            {b.type === 'callout' && (
              <span className="pe-callout-ic" contentEditable={false}>
                <Lightbulb size={17} strokeWidth={1.8} />
              </span>
            )}
            {b.type === 'image' && (
              <div className="pe-figure" contentEditable={false}>
                {goodSrc(b.src) ? (
                  <div
                    className="pe-img"
                    tabIndex={0}
                    role="img"
                    aria-label={inlineText(b.text) || 'Image'}
                    ref={(el) => {
                      if (el) figs.current.set(b.id, el);
                      else figs.current.delete(b.id);
                    }}
                    onKeyDown={(e) => onFigKey(i, e)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.currentTarget.focus();
                    }}
                  >
                    <img src={b.src} alt="" draggable={false} />
                  </div>
                ) : (
                  <button type="button" className="pe-img-empty" onClick={() => pickImage(b.id)}>
                    <ImageIcon size={16} strokeWidth={1.8} /> Add an image
                  </button>
                )}
              </div>
            )}
            <BlockText
              block={b}
              rich={b.type !== 'code'}
              className={b.type === 'image' ? 'pe-caption' : ''}
              register={(el) => (el ? els.current.set(b.id, el) : els.current.delete(b.id))}
              placeholder={PLACEHOLDER[b.type] ?? (blocks.length === 1 ? 'Start writing, or type / for blocks' : 'Type / for blocks')}
              onInput={(el, ev) => onInput(i, el, ev)}
              onKeyDown={(e) => onKey(i, e)}
              onPaste={(e) => onPaste(i, e)}
              onClick={onTextClick}
              onBlur={() => setTimeout(() => setMenu((m) => (m?.id === b.id ? null : m)), 120)}
            />
            {menu?.id === b.id && options.length > 0 && (
              <div className="slash-menu" role="listbox">
                {options.map((o, j) => {
                  const Ic = o.icon;
                  return (
                    <button
                      key={o.type}
                      type="button"
                      role="option"
                      aria-selected={j === menu.i}
                      className={j === menu.i ? 'on' : ''}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(i, o.type);
                      }}
                      onMouseEnter={() => setMenu({ ...menu, i: j })}
                    >
                      <span className="slash-ic">
                        <Ic size={16} strokeWidth={1.8} />
                      </span>
                      <span className="slash-tx">
                        <b>{o.label}</b>
                        <span>{o.hint}</span>
                      </span>
                      {o.keys && <kbd>{o.keys}</kbd>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {live && <div className="pe-peers" ref={peersEl} contentEditable={false} aria-hidden />}
      <div className="pe-foot" contentEditable={false}>
        {words === 1 ? '1 word' : `${words.toLocaleString()} words`}
        {words > 0 && ` · ${Math.max(1, Math.round(words / 230))} min read`}
      </div>

      {drop !== null && <div className="pe-drop" style={{ top: drop }} />}

      {tb && tbBlock && !link && (
        <div className="pe-toolbar" style={{ left: tb.x, top: tb.y }} onMouseDown={(e) => e.preventDefault()}>
          {tbBlock.type !== 'image' && (
            <>
              <button type="button" className="pe-tb-turn" aria-expanded={tb.turn} onClick={() => setTb({ ...tb, turn: !tb.turn })}>
                {KINDS.find((k) => k.type === tbBlock.type)?.label ?? 'Text'}
                <ChevronDown size={13} strokeWidth={2} />
              </button>
              <span className="pe-tb-sep" />
            </>
          )}
          {FORMATS.map((f) => {
            const Ic = f.icon;
            return (
              <button
                key={f.mark}
                type="button"
                className={tb.marks[f.mark] ? 'on' : ''}
                aria-label={f.label}
                aria-pressed={tb.marks[f.mark]}
                title={`${f.label} (${f.keys})`}
                onClick={() => (f.mark === 'a' ? openLink() : toggle(f.mark))}
              >
                <Ic size={15} strokeWidth={2} />
              </button>
            );
          })}
          {tb.turn && (
            <div className="pe-menu pe-turn" role="menu">
              {TEXT_KINDS.map((k) => {
                const Ic = k.icon;
                return (
                  <button
                    key={k.type}
                    type="button"
                    role="menuitem"
                    className={k.type === tbBlock.type ? 'on' : ''}
                    onClick={() => {
                      setTb(null);
                      const j = idx(tb.id);
                      if (j >= 0) retype(j, k.type);
                    }}
                  >
                    <Ic size={15} strokeWidth={1.8} />
                    {k.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {link && (
        <div className="pe-link" style={{ left: link.x, top: link.y }}>
          <Link size={14} strokeWidth={2} />
          <input
            autoFocus
            className={link.bad ? 'bad' : ''}
            placeholder="Paste or type a link"
            value={link.value}
            spellCheck={false}
            onChange={(e) => setLink({ ...link, value: e.target.value, bad: false })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink(link.value);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setLink(null);
                focus(link.id, link.from, { to: link.to });
              }
            }}
            onBlur={() => setLink(null)}
          />
          {link.had && (
            <button type="button" aria-label="Remove link" title="Remove link" onMouseDown={(e) => e.preventDefault()} onClick={() => applyLink('')}>
              <Unlink size={14} strokeWidth={2} />
            </button>
          )}
        </div>
      )}

      {bmenu && bmBlock && (
        <div className="pe-menu pe-bmenu" role="menu" style={{ left: bmenu.x, top: bmenu.y }}>
          {bmenu.turn ? (
            TEXT_KINDS.map((k) => {
              const Ic = k.icon;
              return (
                <button
                  key={k.type}
                  type="button"
                  role="menuitem"
                  className={k.type === bmBlock.type ? 'on' : ''}
                  onClick={() => {
                    setBmenu(null);
                    const j = idx(bmBlock.id);
                    if (j >= 0) retype(j, k.type);
                  }}
                >
                  <Ic size={15} strokeWidth={1.8} />
                  {k.label}
                </button>
              );
            })
          ) : (
            <>
              {TEXT_KINDS.some((k) => k.type === bmBlock.type) && (
                <button type="button" role="menuitem" onClick={() => setBmenu({ ...bmenu, turn: true })}>
                  <Type size={15} strokeWidth={1.8} />
                  Turn into
                  <ChevronRight size={14} strokeWidth={1.8} className="pe-menu-end" />
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setBmenu(null);
                  duplicate(idx(bmBlock.id));
                }}
              >
                <Copy size={15} strokeWidth={1.8} />
                Duplicate
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={idx(bmBlock.id) <= 0}
                onClick={() => {
                  setBmenu(null);
                  const j = idx(bmBlock.id);
                  moveTo(j, j - 1);
                }}
              >
                <ArrowUp size={15} strokeWidth={1.8} />
                Move up
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={idx(bmBlock.id) >= blocks.length - 1}
                onClick={() => {
                  setBmenu(null);
                  const j = idx(bmBlock.id);
                  moveTo(j, j + 2);
                }}
              >
                <ArrowDown size={15} strokeWidth={1.8} />
                Move down
              </button>
              <button
                type="button"
                role="menuitem"
                className="danger"
                onClick={() => {
                  setBmenu(null);
                  removeAt(idx(bmBlock.id));
                }}
              >
                <Trash2 size={15} strokeWidth={1.8} />
                Delete
              </button>
            </>
          )}
        </div>
      )}

      {cmenu && (
        <div className="pe-menu pe-cmenu" role="menu" style={{ left: cmenu.x, top: cmenu.y }} onMouseDown={(e) => e.preventDefault()}>
          {(
            [
              ['rowAbove', 'Insert row above'],
              ['rowBelow', 'Insert row below'],
              ['colLeft', 'Insert column left'],
              ['colRight', 'Insert column right'],
              ['delRow', 'Delete row'],
              ['delCol', 'Delete column'],
              ['delTable', 'Delete table'],
            ] as const
          ).map(([op, label]) => (
            <button key={op} type="button" role="menuitem" className={op.startsWith('del') ? 'danger' : ''} onClick={() => tableOp(idx(cmenu.id), op, cmenu.r, cmenu.c)}>
              {op.startsWith('del') ? <Trash2 size={14} strokeWidth={1.8} /> : <Plus size={14} strokeWidth={1.8} />}
              {label}
            </button>
          ))}
        </div>
      )}

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = imageFiles(e.currentTarget.files);
          const id = fileFor.current;
          fileFor.current = null;
          if (!files.length) return;
          const j = id ? idx(id) : -1;
          const t = j >= 0 ? pageRef.current.blocks[j] : undefined;
          if (t?.type === 'image') {
            // Filling an image block that has no picture yet.
            void imageSrc(files[0]!).then((src) => {
              const k = idx(t.id);
              if (!src || k < 0) return;
              const next = [...pageRef.current.blocks];
              next[k] = { ...next[k]!, src };
              commit(next);
            });
            return;
          }
          void addImages(j >= 0 ? j + 1 : pageRef.current.blocks.length, files, id ?? undefined);
        }}
      />
    </div>
  );
}

/** One block's text. The DOM owns what's typed; React only writes it when the text changes from outside (undo, a split, a join). */
function BlockText({
  block,
  rich,
  className,
  register,
  placeholder,
  onInput,
  onKeyDown,
  onPaste,
  onClick,
  onBlur,
}: {
  block: Block;
  rich: boolean;
  className: string;
  register: (el: HTMLDivElement | null) => void;
  placeholder: string;
  onInput: (el: HTMLDivElement, ev: Event) => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onPaste: (e: ClipboardEvent<HTMLDivElement>) => void;
  onClick: (e: ReactMouseEvent<HTMLDivElement>) => void;
  onBlur: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Changed from outside (undo, a split, or a teammate typing): if the caret is here, keep it in place.
    const sel = document.activeElement === el ? getSel(el) : null;
    let was = '';
    if (!rich) {
      if (el.textContent === block.text) return;
      was = el.textContent ?? '';
      el.textContent = block.text;
    } else {
      const want = runsToHtml(parseInline(block.text));
      const have = domRuns(el);
      if (runsToHtml(have) === want) return;
      was = runsText(have);
      el.innerHTML = want;
    }
    if (sel) {
      const now = rich ? runsText(parseInline(block.text)) : block.text;
      setSel(el, mapOffset(sel[0], was, now), mapOffset(sel[1], was, now));
    }
  }, [block.text, rich]);
  useEffect(() => () => register(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      ref={(el) => {
        ref.current = el;
        register(el);
      }}
      className={`pe-text ${className}`}
      contentEditable={rich ? 'true' : 'plaintext-only'}
      suppressContentEditableWarning
      spellCheck
      data-ph={placeholder}
      onInput={(e) => onInput(e.currentTarget, e.nativeEvent)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onClick={onClick}
      onBlur={onBlur}
    />
  );
}

/** One table cell: plain text, owned by the DOM like a block's text. */
function Cell({
  value,
  register,
  onInput,
  onKeyDown,
  onFocus,
  onBlur,
  onContextMenu,
}: {
  value: string;
  register: (el: HTMLDivElement | null) => void;
  onInput: (el: HTMLDivElement) => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onFocus: () => void;
  onBlur: () => void;
  onContextMenu: (e: ReactMouseEvent<HTMLDivElement>) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const was = (el.textContent ?? '').replace(/\n$/, '');
    if (was === value) return;
    const sel = document.activeElement === el ? getSel(el) : null;
    el.textContent = value;
    if (sel) setSel(el, mapOffset(sel[0], was, value), mapOffset(sel[1], was, value));
  }, [value]);
  return (
    <div
      ref={(el) => {
        ref.current = el;
        register(el);
      }}
      className="pe-cell"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck
      onInput={(e) => onInput(e.currentTarget)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      onContextMenu={onContextMenu}
      onPaste={(e) => {
        // Cells hold plain text on one line.
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s*\r?\n\s*/g, ' '));
      }}
    />
  );
}
