import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { block } from '@/domain/blocks';
import type { Block, ChatMessage, DayRecap, Memory, Note, Segment } from '@/domain/types';
import { uid } from '@/lib/id';
import { storage } from '@/lib/storage';
import { toDateKey } from '@/lib/time';

/**
 * Notes, memories and the Ask thread. The notes themselves are small (bullets), so they live in
 * one store; the raw segments (audio paths and transcripts) live in their own store, keyed by
 * note, so a day of listening doesn't make every write of the notes list heavy.
 */

type NotesState = {
  notes: Note[];
  memories: Memory[];
  recaps: Record<string, DayRecap>;
  add: (note: Note) => void;
  update: (id: string, patch: Partial<Note>) => void;
  remove: (id: string) => void;
  /** A blank note you write yourself. Returns its id. */
  create: () => string;
  setBlocks: (noteId: string, blocks: Block[]) => void;
  toggleTodo: (noteId: string, blockId: string) => void;
  addMemory: (text: string, noteId?: string) => void;
  removeMemory: (id: string) => void;
  togglePin: (id: string) => void;
  setRecap: (r: DayRecap) => void;
  clear: () => void;
};

export const useNotes = create<NotesState>()(
  persist(
    (set) => ({
      notes: [],
      memories: [],
      recaps: {},
      add: (note) => set((s) => ({ notes: [note, ...s.notes] })),
      update: (id, patch) => set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) })),
      create: () => {
        const now = Date.now();
        const id = uid('note');
        const note: Note = {
          id,
          status: 'ready',
          source: 'written',
          startedAt: now,
          endedAt: now,
          updatedAt: now,
          seconds: 0,
          title: '',
          kind: 'other',
          summary: '',
          blocks: [block('p')],
          people: [],
          remember: [],
          edited: true,
        };
        set((s) => ({ notes: [note, ...s.notes] }));
        return id;
      },
      setBlocks: (noteId, blocks) =>
        set((s) => ({ notes: s.notes.map((n) => (n.id === noteId ? { ...n, blocks, edited: true, updatedAt: Date.now() } : n)) })),
      remove: (id) =>
        set((s) => ({ notes: s.notes.filter((n) => n.id !== id), memories: s.memories.filter((m) => m.noteId !== id) })),
      toggleTodo: (noteId, blockId) =>
        set((s) => ({
          notes: s.notes.map((n) =>
            n.id === noteId ? { ...n, blocks: n.blocks.map((b) => (b.id === blockId ? { ...b, done: !b.done } : b)) } : n,
          ),
        })),
      addMemory: (text, noteId) =>
        set((s) => {
          const clean = text.trim();
          if (!clean || s.memories.some((m) => m.text.toLowerCase() === clean.toLowerCase())) return s;
          return { memories: [{ id: uid('mem'), text: clean, noteId, createdAt: Date.now() }, ...s.memories].slice(0, 500) };
        }),
      removeMemory: (id) => set((s) => ({ memories: s.memories.filter((m) => m.id !== id) })),
      togglePin: (id) => set((s) => ({ memories: s.memories.map((m) => (m.id === id ? { ...m, pinned: !m.pinned } : m)) })),
      setRecap: (r) => set((s) => ({ recaps: { ...s.recaps, [r.date]: r } })),
      clear: () => set({ notes: [], memories: [], recaps: {} }),
    }),
    {
      name: 'tentey.notes',
      storage: createJSONStorage(() => storage),
      version: 2,
      // Version 1 notes (emoji + flat bullets) came from the preview builds only: start them over.
      migrate: (old) => {
        const o = (old ?? {}) as Partial<NotesState>;
        return { notes: [], memories: o.memories ?? [], recaps: o.recaps ?? {} } as never;
      },
    },
  ),
);

type SegmentsState = {
  byNote: Record<string, Segment[]>;
  append: (noteId: string, seg: Segment) => number;
  patch: (noteId: string, index: number, patch: Partial<Segment>) => void;
  set: (noteId: string, segs: Segment[]) => void;
  drop: (noteId: string) => void;
  clear: () => void;
};

export const useSegments = create<SegmentsState>()(
  persist(
    (set, get) => ({
      byNote: {},
      append: (noteId, seg) => {
        const list = get().byNote[noteId] ?? [];
        set((s) => ({ byNote: { ...s.byNote, [noteId]: [...list, seg] } }));
        return list.length;
      },
      patch: (noteId, index, patch) =>
        set((s) => {
          const list = s.byNote[noteId];
          if (!list?.[index]) return s;
          return { byNote: { ...s.byNote, [noteId]: list.map((x, i) => (i === index ? { ...x, ...patch } : x)) } };
        }),
      set: (noteId, segs) => set((s) => ({ byNote: { ...s.byNote, [noteId]: segs } })),
      drop: (noteId) =>
        set((s) => {
          const { [noteId]: _gone, ...rest } = s.byNote;
          return { byNote: rest };
        }),
      clear: () => set({ byNote: {} }),
    }),
    { name: 'tentey.segments', storage: createJSONStorage(() => storage), version: 1 },
  ),
);

type ChatState = {
  messages: ChatMessage[];
  push: (m: ChatMessage) => void;
  update: (id: string, patch: Partial<ChatMessage>) => void;
  clear: () => void;
};

export const useChat = create<ChatState>()(
  persist(
    (set) => ({
      messages: [],
      push: (m) => set((s) => ({ messages: [...s.messages, m].slice(-200) })),
      update: (id, patch) => set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),
      clear: () => set({ messages: [] }),
    }),
    {
      name: 'tentey.chat',
      storage: createJSONStorage(() => storage),
      version: 1,
      // An answer that was still coming when the app closed never will.
      partialize: (s) => ({ messages: s.messages.filter((m) => !m.pending) }),
    },
  ),
);

export const noteDay = (n: Pick<Note, 'startedAt'>) => toDateKey(new Date(n.startedAt));

/** Notes on a given day, oldest first (how a day reads). */
export function notesOn(notes: Note[], date: string): Note[] {
  return notes.filter((n) => noteDay(n) === date).sort((a, b) => a.startedAt - b.startedAt);
}

/** An action item with a due date, and the note it came from. */
export type DueItem = { todo: Block; note: Note };

/** Action items due on a day, ticked ones included so they don't vanish when you tick them; for today, also anything still open and overdue. Soonest first. */
export function dueOn(notes: Note[], date: string, withOverdue = false): DueItem[] {
  const out: DueItem[] = [];
  for (const note of notes) {
    if (note.status !== 'ready') continue;
    for (const b of note.blocks) {
      if (b.type !== 'todo' || !b.due || !b.text.trim()) continue;
      const day = b.due.slice(0, 10);
      if (day === date || (withOverdue && day < date && !b.done)) out.push({ todo: b, note });
    }
  }
  return out.sort((a, b) => (a.todo.due! < b.todo.due! ? -1 : a.todo.due! > b.todo.due! ? 1 : 0));
}

/** Days that have an open action item due, for the dots on the week strip. */
export function dueDays(notes: Note[]): Set<string> {
  const days = new Set<string>();
  for (const n of notes) for (const b of n.blocks) if (b.type === 'todo' && b.due && !b.done && b.text.trim()) days.add(b.due.slice(0, 10));
  return days;
}
