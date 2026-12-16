import { CheckSquare, Code, Heading1, Heading2, Heading3, List, ListOrdered, Minus, Quote, Type } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type ComponentType, type KeyboardEvent } from 'react';

import { newBlock, type Block, type BlockType, type Page } from '@/lib/docs';

/**
 * A page you write like Notion: one block per line. Markdown shortcuts as you type ("# " for a
 * heading, "- " for a list, "[] " for a to-do, "> " for a quote, "```" for code, "---" for a line),
 * "/" for a menu of blocks, and Ctrl+Alt+0 to 6 to turn a block into another kind.
 */

const KINDS: { type: BlockType; label: string; hint: string; icon: ComponentType<{ size?: number; strokeWidth?: number }>; keys: string }[] = [
  { type: 'p', label: 'Text', hint: 'Plain writing', icon: Type, keys: 'Ctrl+Alt+0' },
  { type: 'h1', label: 'Heading 1', hint: 'Big section heading', icon: Heading1, keys: 'Ctrl+Alt+1' },
  { type: 'h2', label: 'Heading 2', hint: 'Medium heading', icon: Heading2, keys: 'Ctrl+Alt+2' },
  { type: 'h3', label: 'Heading 3', hint: 'Small heading', icon: Heading3, keys: 'Ctrl+Alt+3' },
  { type: 'todo', label: 'To-do', hint: 'Track a task', icon: CheckSquare, keys: 'Ctrl+Alt+4' },
  { type: 'li', label: 'Bulleted list', hint: 'A simple list', icon: List, keys: 'Ctrl+Alt+5' },
  { type: 'ol', label: 'Numbered list', hint: 'A list in order', icon: ListOrdered, keys: 'Ctrl+Alt+6' },
  { type: 'quote', label: 'Quote', hint: 'Set a passage apart', icon: Quote, keys: '' },
  { type: 'code', label: 'Code', hint: 'Monospace, keeps spacing', icon: Code, keys: '' },
  { type: 'divider', label: 'Divider', hint: 'A line between sections', icon: Minus, keys: '' },
];
const LISTS: BlockType[] = ['li', 'ol', 'todo'];
const PLACEHOLDER: Partial<Record<BlockType, string>> = { h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', li: 'List', ol: 'List', todo: 'To-do', quote: 'Quote', code: 'Code' };

function caretOf(el: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return 0;
  const r = sel.getRangeAt(0);
  const pre = r.cloneRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}
function setCaret(el: HTMLElement, offset: number) {
  el.focus({ preventScroll: false });
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  let left = offset;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.textContent?.length ?? 0;
    if (left <= len) {
      range.setStart(n, left);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    left -= len;
  }
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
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

/** Turns a markdown-ish line into a block ("- milk" is a list item). */
function fromLine(line: string): Block {
  const m = /^(#{1,3}) (.*)$/.exec(line);
  if (m) return newBlock(`h${m[1]!.length}` as BlockType, m[2]);
  if (/^[-*] \[[ xX]\] /.test(line)) return { ...newBlock('todo', line.slice(6)), done: /\[[xX]\]/.test(line.slice(2, 5)) };
  if (/^[-*•] /.test(line)) return newBlock('li', line.slice(2));
  if (/^\d+[.)] /.test(line)) return newBlock('ol', line.replace(/^\d+[.)] /, ''));
  if (/^> /.test(line)) return newBlock('quote', line.slice(2));
  if (/^(---|\*\*\*)$/.test(line.trim())) return newBlock('divider');
  return newBlock('p', line);
}

export function PageEditor({ page, onChange }: { page: Page; onChange: (p: Page) => void }) {
  const els = useRef(new Map<string, HTMLDivElement>());
  const pending = useRef<{ id: string; at: number | 'end' } | null>(null);
  const [menu, setMenu] = useState<{ id: string; q: string; i: number } | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const title = useRef<HTMLTextAreaElement>(null);

  const update = useCallback((blocks: Block[], extra: Partial<Page> = {}) => onChange({ ...pageRef.current, ...extra, blocks, updatedAt: Date.now() }), [onChange]);

  // Put the caret where the last change wants it, once the block is on screen.
  useLayoutEffect(() => {
    const p = pending.current;
    if (!p) return;
    const el = els.current.get(p.id);
    if (!el) return;
    pending.current = null;
    setCaret(el, p.at === 'end' ? (el.textContent?.length ?? 0) : p.at);
  });

  // Grow the title box with its text.
  useLayoutEffect(() => {
    const t = title.current;
    if (!t) return;
    t.style.height = '0px';
    t.style.height = `${t.scrollHeight}px`;
  }, [page.title]);

  const focus = (id: string, at: number | 'end') => {
    pending.current = { id, at };
    const el = els.current.get(id);
    if (el) {
      pending.current = null;
      setCaret(el, at === 'end' ? (el.textContent?.length ?? 0) : at);
    }
  };

  const setType = (i: number, type: BlockType, text?: string, caret?: number) => {
    const blocks = [...pageRef.current.blocks];
    const b = blocks[i]!;
    if (type === 'divider') {
      blocks[i] = { ...b, type: 'divider', text: '' };
      const after = newBlock();
      if (!blocks[i + 1] || blocks[i + 1]!.type === 'divider') blocks.splice(i + 1, 0, after);
      pending.current = { id: (blocks[i + 1] ?? after).id, at: 0 };
      update(blocks);
      return;
    }
    blocks[i] = { ...b, type, text: text ?? b.text, ...(type === 'todo' ? { done: b.done ?? false } : {}) };
    const el = els.current.get(b.id);
    if (el && text !== undefined) el.textContent = text;
    pending.current = { id: b.id, at: caret ?? (text !== undefined ? 0 : 'end') };
    update(blocks);
  };

  const onInput = (i: number, el: HTMLDivElement) => {
    const b = pageRef.current.blocks[i]!;
    const text = el.textContent ?? '';
    // Markdown shortcuts at the start of a block.
    if (b.type !== 'code') {
      const short: [RegExp, BlockType][] = [
        [/^# /, 'h1'],
        [/^## /, 'h2'],
        [/^### /, 'h3'],
        [/^[-*+] \[ ?\] /, 'todo'],
        [/^\[ ?\] /, 'todo'],
        [/^[-*+] /, 'li'],
        [/^1[.)] /, 'ol'],
        [/^> /, 'quote'],
      ];
      for (const [re, type] of short) {
        const m = re.exec(text);
        if (m && b.type !== type) return setType(i, type, text.slice(m[0].length), Math.max(0, caretOf(el) - m[0].length));
      }
      if (text === '```') return setType(i, 'code', '');
      if (text === '---') return setType(i, 'divider');
    }
    if (text.startsWith('/') && !text.includes(' ') && b.type !== 'code') setMenu({ id: b.id, q: text.slice(1).toLowerCase(), i: 0 });
    else if (menu) setMenu(null);
    const blocks = [...pageRef.current.blocks];
    blocks[i] = { ...b, text };
    update(blocks);
  };

  const options = menu ? KINDS.filter((k) => !menu.q || k.label.toLowerCase().includes(menu.q) || k.type.startsWith(menu.q)) : [];
  const pick = (i: number, type: BlockType) => {
    setMenu(null);
    setType(i, type, '');
  };

  const onKey = (i: number, e: KeyboardEvent<HTMLDivElement>) => {
    const blocks = pageRef.current.blocks;
    const b = blocks[i]!;
    const el = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;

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

    if (mod && e.altKey && /^[0-6]$/.test(e.key)) {
      e.preventDefault();
      return setType(i, (['p', 'h1', 'h2', 'h3', 'todo', 'li', 'ol'] as BlockType[])[Number(e.key)]!);
    }
    if (mod && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const j = e.key === 'ArrowUp' ? i - 1 : i + 1;
      if (j < 0 || j >= blocks.length) return;
      const next = [...blocks];
      [next[i], next[j]] = [next[j]!, next[i]!];
      pending.current = { id: b.id, at: caretOf(el) };
      update(next);
      return;
    }
    if (mod && e.key === 'Enter' && b.type === 'todo') {
      e.preventDefault();
      const next = [...blocks];
      next[i] = { ...b, done: !b.done };
      return update(next);
    }
    if (mod && e.key.toLowerCase() === 'd' && e.shiftKey) {
      // Ctrl+Shift+D duplicates the block.
      e.preventDefault();
      const copy = { ...b, id: newBlock().id };
      const next = [...blocks];
      next.splice(i + 1, 0, copy);
      pending.current = { id: copy.id, at: 'end' };
      update(next);
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && b.type !== 'code') {
      e.preventDefault();
      const text = el.textContent ?? '';
      if (LISTS.includes(b.type) && text === '') return setType(i, 'p');
      const at = caretOf(el);
      const before = text.slice(0, at);
      const after = text.slice(at);
      el.textContent = before;
      const nb = newBlock(LISTS.includes(b.type) ? b.type : 'p', after);
      if (nb.type === 'todo') nb.done = false;
      const next = [...blocks];
      next[i] = { ...b, text: before };
      next.splice(i + 1, 0, nb);
      pending.current = { id: nb.id, at: 0 };
      update(next);
      return;
    }
    if (e.key === 'Enter' && b.type === 'code' && mod) {
      e.preventDefault();
      const nb = newBlock();
      const next = [...blocks];
      next.splice(i + 1, 0, nb);
      pending.current = { id: nb.id, at: 0 };
      update(next);
      return;
    }
    if (e.key === 'Backspace' && caretOf(el) === 0 && window.getSelection()?.isCollapsed) {
      if (b.type !== 'p') {
        e.preventDefault();
        return setType(i, 'p');
      }
      if (i === 0) return;
      e.preventDefault();
      const prev = blocks[i - 1]!;
      const next = [...blocks];
      if (prev.type === 'divider') {
        next.splice(i - 1, 1);
        pending.current = { id: b.id, at: 0 };
        update(next);
        return;
      }
      const join = prev.text.length;
      next[i - 1] = { ...prev, text: prev.text + (el.textContent ?? '') };
      next.splice(i, 1);
      const pel = els.current.get(prev.id);
      if (pel) pel.textContent = next[i - 1]!.text;
      pending.current = { id: prev.id, at: join };
      update(next);
      return;
    }
    if (e.key === 'ArrowUp' && !e.shiftKey && onEdgeLine(el, true)) {
      let j = i - 1;
      while (j >= 0 && blocks[j]!.type === 'divider') j--;
      if (j >= 0) {
        e.preventDefault();
        focus(blocks[j]!.id, 'end');
      } else if (i === 0) {
        e.preventDefault();
        title.current?.focus();
      }
      return;
    }
    if (e.key === 'ArrowDown' && !e.shiftKey && onEdgeLine(el, false)) {
      let j = i + 1;
      while (j < blocks.length && blocks[j]!.type === 'divider') j++;
      if (j < blocks.length) {
        e.preventDefault();
        focus(blocks[j]!.id, 0);
      }
    }
  };

  // Pasting several lines makes several blocks, reading markdown as it goes.
  const onPaste = (i: number, e: ClipboardEvent<HTMLDivElement>) => {
    const text = e.clipboardData.getData('text/plain');
    const b = pageRef.current.blocks[i]!;
    if (!text.includes('\n') || b.type === 'code') return;
    e.preventDefault();
    const el = e.currentTarget;
    const at = caretOf(el);
    const cur = el.textContent ?? '';
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const made = lines.map(fromLine);
    const first = made.shift()!;
    const tail = cur.slice(at);
    const next = [...pageRef.current.blocks];
    next[i] = { ...b, text: cur.slice(0, at) + first.text };
    el.textContent = next[i]!.text;
    const last = made[made.length - 1];
    if (last) last.text += tail;
    else next[i]!.text += tail;
    next.splice(i + 1, 0, ...made);
    const end = last ?? next[i]!;
    pending.current = { id: end.id, at: end.text.length - tail.length };
    update(next);
  };

  const blocks = page.blocks;
  let n = 0;
  return (
    <div
      className="page-ed"
      onMouseDown={(e) => {
        // A click below the last block lands in it (or a new one).
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'p' && !last.text) return focus(last.id, 0);
        const nb = newBlock();
        pending.current = { id: nb.id, at: 0 };
        update([...blocks, nb]);
      }}
    >
      <textarea
        ref={title}
        className="page-title"
        rows={1}
        placeholder="Untitled"
        value={page.title}
        onChange={(e) => onChange({ ...pageRef.current, title: e.target.value.replace(/\n/g, ''), updatedAt: Date.now() })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'ArrowDown' && (e.currentTarget.selectionStart ?? 0) >= page.title.length)) {
            e.preventDefault();
            const first = blocks[0];
            if (first) focus(first.id, 0);
          }
        }}
      />
      {blocks.map((b, i) => {
        n = b.type === 'ol' ? n + 1 : 0;
        if (b.type === 'divider')
          return (
            <div key={b.id} className="blk-row t-divider" contentEditable={false}>
              <hr />
            </div>
          );
        return (
          <div key={b.id} className={`blk-row t-${b.type} ${b.done ? 'is-done' : ''}`} data-n={b.type === 'ol' ? `${n}.` : undefined}>
            {b.type === 'todo' && (
              <button
                type="button"
                className={`blk-check ${b.done ? 'on' : ''}`}
                aria-label={b.done ? 'Mark not done' : 'Mark done'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = [...pageRef.current.blocks];
                  next[i] = { ...b, done: !b.done };
                  update(next);
                }}
              >
                {b.done && (
                  <svg viewBox="0 0 12 12" width="10" height="10">
                    <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            )}
            <BlockText
              block={b}
              register={(el) => (el ? els.current.set(b.id, el) : els.current.delete(b.id))}
              placeholder={PLACEHOLDER[b.type] ?? (blocks.length === 1 ? 'Start writing, or type / for blocks' : 'Type / for blocks')}
              onInput={(el) => onInput(i, el)}
              onKeyDown={(e) => onKey(i, e)}
              onPaste={(e) => onPaste(i, e)}
              onBlur={() => setTimeout(() => setMenu((m) => (m?.id === b.id ? null : m)), 120)}
            />
            {menu?.id === b.id && options.length > 0 && (
              <div className="slash-menu" role="listbox">
                {options.map((o, j) => {
                  const Icon = o.icon;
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
                        <Icon size={16} strokeWidth={1.8} />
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
    </div>
  );
}

/** One block's text. The DOM owns what's typed; React only sets it when the text changes from outside. */
function BlockText({
  block,
  register,
  placeholder,
  onInput,
  onKeyDown,
  onPaste,
  onBlur,
}: {
  block: Block;
  register: (el: HTMLDivElement | null) => void;
  placeholder: string;
  onInput: (el: HTMLDivElement) => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onPaste: (e: ClipboardEvent<HTMLDivElement>) => void;
  onBlur: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (ref.current && ref.current.textContent !== block.text) ref.current.textContent = block.text;
  }, [block.text]);
  useEffect(() => () => register(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      ref={(el) => {
        ref.current = el;
        register(el);
      }}
      className="pe-text"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck
      data-ph={placeholder}
      onInput={(e) => onInput(e.currentTarget)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onBlur={onBlur}
    />
  );
}
