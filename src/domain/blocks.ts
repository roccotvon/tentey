import type { Block, BlockType, Note, NoteKind, SectionIcon } from '@/domain/types';
import { uid } from '@/lib/id';

/** Helpers for a note's blocks: building them from Tentey's write-up, and reading them back out. */

export const block = (type: BlockType, text = '', extra: Partial<Block> = {}): Block => ({ id: uid('b'), type, text, ...extra });

type WriteUp = {
  sections: { heading: string; icon?: SectionIcon; bullets: string[] }[];
  todos: { text: string; due?: string | null }[];
  followups: string[];
};

/** Tentey's write-up as blocks: a heading per section, then the to-dos, then what's still open. */
export function blocksFrom(out: WriteUp): Block[] {
  const blocks: Block[] = [];
  for (const s of out.sections) {
    const bullets = s.bullets.map((b) => b.trim()).filter(Boolean);
    if (!bullets.length) continue;
    if (s.heading.trim()) blocks.push(block('h', s.heading.trim(), { icon: s.icon ?? 'topic' }));
    bullets.forEach((b) => blocks.push(block('li', b)));
  }
  const todos = out.todos.filter((t) => t.text.trim());
  if (todos.length) {
    blocks.push(block('h', 'Next steps', { icon: 'action' }));
    todos.forEach((t) => blocks.push(block('todo', t.text.trim(), { done: false, ...(t.due ? { due: t.due } : {}) })));
  }
  const open = out.followups.map((f) => f.trim()).filter(Boolean);
  if (open.length) {
    blocks.push(block('h', 'Still open', { icon: 'question' }));
    open.forEach((f) => blocks.push(block('li', f)));
  }
  return blocks;
}

/** Text without its **bold** marks: for search, sharing as plain text and anything that isn't drawn rich. */
export const plain = (s: string): string => s.replace(/\*\*/g, '');

/** Text split into plain and bold runs, for drawing. An unclosed `**` is shown as written. */
export function runs(s: string): { text: string; bold: boolean }[] {
  const parts = s.split('**');
  if (parts.length % 2 === 0) return [{ text: s, bold: false }];
  return parts.map((text, i) => ({ text, bold: i % 2 === 1 })).filter((r) => r.text);
}

/** The written lines of a note (bullets and text), for search, Ask and recaps. */
export const noteLines = (n: Pick<Note, 'blocks'>): string[] =>
  n.blocks.filter((b) => (b.type === 'li' || b.type === 'p') && b.text.trim()).map((b) => plain(b.text.trim()));

export const noteTodos = (n: Pick<Note, 'blocks'>): Block[] => n.blocks.filter((b) => b.type === 'todo' && b.text.trim());

/** Everything searchable in a note. */
export const noteHaystack = (n: Note): string =>
  plain([n.title, n.summary, n.eventTitle ?? '', ...n.people, ...n.blocks.map((b) => b.text)].join(' ')).toLowerCase();

/** The first line worth showing on a card when there's no summary. */
export const notePreview = (n: Note): string => plain(n.summary) || noteLines(n)[0] || '';

/** A note as plain text, for sharing outside the app. */
export function noteAsText(n: Note): string {
  const when = new Date(n.startedAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const lines = [n.title, when, ''];
  if (n.summary) lines.push(plain(n.summary), '');
  for (const b of n.blocks) {
    if (!b.text.trim()) continue;
    const t = plain(b.text);
    if (b.type === 'h') lines.push('', t.toUpperCase());
    else if (b.type === 'li') lines.push(`• ${t}`);
    else if (b.type === 'todo') lines.push(`${b.done ? '☑' : '☐'} ${t}`);
    else lines.push(t);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export const KIND_LABEL: Record<NoteKind, string> = {
  meeting: 'Meeting',
  class: 'Class',
  convo: 'Conversation',
  thought: 'Thought',
  call: 'Call',
  other: 'Note',
};
