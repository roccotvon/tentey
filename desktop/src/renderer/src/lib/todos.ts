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
