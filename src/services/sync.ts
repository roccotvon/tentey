import { AppState } from 'react-native';

import type { Note } from '@/domain/types';
import { useNotes } from '@/state/notes';

import { supabase } from './auth';

/**
 * Keeps a cloud copy of your finished notes (Supabase, your rows only), so texting Tentey and the
 * desktop app see them, and a new phone gets them back. Changes go up a couple of seconds after you
 * stop editing; deletes go up as tombstones. Notes made or edited elsewhere (the desktop app) come
 * down at launch, sign-in, whenever Tentey comes back to the front, and every minute while it's open.
 * When both sides changed a note, the newer edit wins.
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

type Row = { id: string; updated_at: string; deleted: boolean };
let pulling = false;
let lastPull = 0;

/** Brings down notes that are new or newer elsewhere, and notes deleted elsewhere. */
async function pull() {
  if (pulling || !(await signedIn())) return;
  pulling = true;
  try {
    const { data: rows, error } = await supabase.from('notes').select('id, updated_at, deleted').order('updated_at', { ascending: false }).limit(2000);
    if (error || !rows) return;
    lastPull = Date.now();
    const local = new Map(useNotes.getState().notes.map((n) => [n.id, n]));
    const want: string[] = [];
    const gone = new Set<string>();
    for (const row of rows as Row[]) {
      const at = Date.parse(row.updated_at);
      const mine = local.get(row.id);
      // Only touch a note that's finished here and has nothing waiting to go up.
      const settled = mine && mine.status === 'ready' && mine.updatedAt <= Math.max(at, pushedAt.get(row.id) ?? 0);
      if (row.deleted) {
        if (mine && settled) gone.add(row.id);
        continue;
      }
      if (!mine) want.push(row.id);
      else if (at > mine.updatedAt && mine.status === 'ready') want.push(row.id);
      else pushedAt.set(row.id, Math.max(pushedAt.get(row.id) ?? 0, Math.min(at, mine.updatedAt)));
    }
    const fresh: Note[] = [];
    for (let i = 0; i < want.length; i += 100) {
      const { data } = await supabase.from('notes').select('id, data, updated_at').in('id', want.slice(i, i + 100));
      for (const r of data ?? []) {
        if (!r.data || typeof r.data !== 'object') continue;
        const n = { ...(r.data as Note), updatedAt: Math.max((r.data as Note).updatedAt ?? 0, Date.parse(r.updated_at)) };
        fresh.push(n);
      }
    }
    if (!fresh.length && !gone.size) return;
    // Mark them as already up to date first, so applying them doesn't send them straight back.
    fresh.forEach((n) => pushedAt.set(n.id, n.updatedAt));
    gone.forEach((id) => pushedAt.delete(id));
    useNotes.setState((s) => {
      const byId = new Map(fresh.map((n) => [n.id, n]));
      const kept = s.notes
        .filter((n) => !gone.has(n.id))
        // A note changed here since the pull started keeps this phone's version.
        .map((n) => (byId.has(n.id) && byId.get(n.id)!.updatedAt > n.updatedAt ? byId.get(n.id)! : n));
      const have = new Set(kept.map((n) => n.id));
      const added = fresh.filter((n) => !have.has(n.id));
      return { notes: [...kept, ...added].sort((a, b) => b.startedAt - a.startedAt) };
    });
  } finally {
    pulling = false;
  }
}

/** Pulls unless it did in the last 20 seconds. */
const pullSoon = () => {
  if (Date.now() - lastPull > 20_000) void pull();
};

let started = false;

/** Starts syncing. Safe to call more than once. */
export function startSync() {
  if (started) return;
  started = true;
  void pull().then(() => soon(500));
  useNotes.subscribe((s, prev) => {
    if (s.notes === prev.notes) return;
    const now = new Set(s.notes.map((n) => n.id));
    // Gone here and once uploaded: tell the cloud. (Notes a pull removed were cleared from pushedAt.)
    prev.notes.forEach((n) => !now.has(n.id) && pushedAt.has(n.id) && deleted.add(n.id));
    soon();
  });
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN') void pull().then(() => soon(500));
    if (event === 'SIGNED_OUT') pushedAt.clear();
  });
  AppState.addEventListener('change', (st) => {
    if (st === 'background') void flush();
    if (st === 'active') pullSoon();
  });
  setInterval(() => AppState.currentState === 'active' && pullSoon(), 60_000);
}
