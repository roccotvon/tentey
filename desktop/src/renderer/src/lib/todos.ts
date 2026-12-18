import { supabase } from './supabase';

type WithBlocks = { id: string; blocks?: { id: string; type: string; done?: boolean }[] };

/** The note with one next step ticked off (or back on). */
export function withTodo<T extends WithBlocks>(note: T, blockId: string, done: boolean): T {
  return { ...note, updatedAt: Date.now(), blocks: (note.blocks ?? []).map((b) => (b.id === blockId ? { ...b, done } : b)) };
}

/**
 * Ticks a next step off (or back on) and saves it to your account. The note is read fresh first,
 * so a change made elsewhere since isn't written over. True when it saved.
 */
export async function saveTodo(noteId: string, blockId: string, done: boolean): Promise<boolean> {
  const { data, error } = await supabase.from('notes').select('data').eq('id', noteId).maybeSingle();
  if (error || !data?.data) return false;
  const next = withTodo(data.data as WithBlocks, blockId, done);
  const saved = await supabase.from('notes').update({ data: next, updated_at: new Date().toISOString() }).eq('id', noteId).select('id');
  return !saved.error && (saved.data?.length ?? 0) > 0;
}

export type TaskItem = { title: string; due?: string };

/**
 * Tasks a teammate's agent handed you, accepted: saved to your account as a note of to-dos (they
 * show with your other next steps). Returns the note's id, or throws when it couldn't save.
 */
export async function acceptTasks(title: string, from: string, items: TaskItem[]): Promise<string> {
  const now = Date.now();
  const stamp = `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const note = {
    id: `note-${stamp}`,
    status: 'ready',
    source: 'written',
    startedAt: now,
    endedAt: now,
    updatedAt: now,
    seconds: 0,
    title: title.trim().slice(0, 120) || 'Tasks',
    kind: 'other',
    summary: `Tasks from ${from}`,
    blocks: items.map((t, i) => ({ id: `b-${stamp}-${i}`, type: 'todo', text: t.title.trim().slice(0, 140), done: false, ...(t.due ? { due: t.due } : {}) })),
    people: [],
    remember: [],
    edited: true,
  };
  const iso = new Date(now).toISOString();
  const { error } = await supabase.from('notes').upsert({ id: note.id, data: note, title: note.title, folder: null, started_at: iso, updated_at: iso, deleted: false });
  if (error) throw new Error('Couldn’t add them to your to-dos. Check your connection.');
  return note.id;
}
