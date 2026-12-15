import { AppState } from 'react-native';

import type { Note } from '@/domain/types';
import { useNotes } from '@/state/notes';

import { supabase } from './auth';

/**
 * Keeps a cloud copy of your finished notes (Supabase, your rows only), so texting Tentey can
 * answer from them and a new phone gets them back. The phone stays the source of truth: changes
 * go up a couple of seconds after you stop editing; deletes go up as tombstones.
 */

const pushedAt = new Map<string, number>();
const deleted = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

const ready = (n: Note) => n.status === 'ready' && (n.title.trim() || n.blocks.some((b) => b.text.trim()));

async function signedIn(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session);
}

async function flush() {
  timer = null;
  if (!(await signedIn())) return;
  const notes = useNotes.getState().notes.filter((n) => ready(n) && (pushedAt.get(n.id) ?? 0) < n.updatedAt);
  for (let i = 0; i < notes.length; i += 50) {
    const batch = notes.slice(i, i + 50);
    const { error } = await supabase.from('notes').upsert(
      batch.map((n) => ({
        id: n.id,
        data: n,
        title: n.title,
        folder: n.folder ?? null,
        started_at: new Date(n.startedAt).toISOString(),
        updated_at: new Date(n.updatedAt).toISOString(),
        deleted: false,
      })),
    );
    if (error) return; // tried again on the next change or launch
    batch.forEach((n) => pushedAt.set(n.id, n.updatedAt));
  }
  if (deleted.size) {
    const ids = [...deleted];
    const { error } = await supabase.from('notes').update({ deleted: true, data: {} }).in('id', ids);
    if (!error) ids.forEach((id) => deleted.delete(id));
  }
}

/** Pushes pending changes now (before something server-side needs them). */
export async function flushNow() {
  if (timer) clearTimeout(timer);
  await flush();
}

const soon = (ms = 2500) => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), ms);
};

/** Pulls notes this phone doesn't have (a reinstall or a new phone). */
async function restore() {
  if (!(await signedIn())) return;
  const local = useNotes.getState().notes;
  const have = new Set(local.map((n) => n.id));
  const { data } = await supabase.from('notes').select('id, data, updated_at').eq('deleted', false).order('started_at', { ascending: false }).limit(1000);
  const missing = (data ?? []).filter((r) => !have.has(r.id) && r.data && typeof r.data === 'object').map((r) => r.data as Note);
  missing.forEach((n) => pushedAt.set(n.id, n.updatedAt));
  local.forEach((n) => {
    const row = data?.find((r) => r.id === n.id);
    if (row) pushedAt.set(n.id, Math.max(pushedAt.get(n.id) ?? 0, Date.parse(row.updated_at)));
  });
  if (missing.length) useNotes.setState((s) => ({ notes: [...s.notes, ...missing].sort((a, b) => b.startedAt - a.startedAt) }));
}

let started = false;

/** Starts syncing. Safe to call more than once. */
export function startSync() {
  if (started) return;
  started = true;
  void restore().then(() => soon(500));
  useNotes.subscribe((s, prev) => {
    if (s.notes === prev.notes) return;
    const now = new Set(s.notes.map((n) => n.id));
    prev.notes.forEach((n) => !now.has(n.id) && pushedAt.has(n.id) && deleted.add(n.id));
    soon();
  });
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN') void restore().then(() => soon(500));
    if (event === 'SIGNED_OUT') pushedAt.clear();
  });
  AppState.addEventListener('change', (st) => st === 'background' && void flush());
}
