import { useCallback, useEffect, useRef, useState } from 'react';

import { pageFromNote, memberColors, type LiveContent } from '@/lib/live/model';
import { createLiveDoc, LiveSession, type LiveCaret, type LivePeer, type LiveStatus, type LiveStore } from '@/lib/live/session';
import { storage } from '@/lib/storage';
import type { Note } from '@/domain/types';
import { supabase } from '@/services/auth';
import { people, profilesById } from '@/services/social';

/**
 * Live team docs on the phone: a note shared into a team becomes a doc everyone in the team edits
 * together, on the phone and the desktop. The sync itself is in lib/live (the same files as the
 * desktop's).
 */

export type { LiveCaret, LivePeer, LiveStatus };

/** Where a doc's copy and unsent edits wait on the phone, so it opens offline and nothing is lost. */
const store: LiveStore = {
  get: (k) => storage.getItem(k) as Promise<string | null> | string | null,
  set: (k, v) => storage.setItem(k, v) as Promise<void> | void,
  remove: (k) => storage.removeItem(k) as Promise<void> | void,
};

/**
 * Makes the live team doc for a note being shared into a team, for its chat card to open. Nothing
 * (the card is the snapshot alone, as before) when live docs aren't on yet or it can't be made.
 */
export async function liveDocFor(teamId: string, note: Note): Promise<{ doc?: string; docKind?: 'page' }> {
  try {
    const doc = await createLiveDoc(supabase, teamId, pageFromNote(`note-${note.id}`, note), `note-${note.id}`);
    return { doc, docKind: 'page' };
  } catch {
    return {};
  }
}

const nameOf = (id: string) => {
  const p = people.getState().byId[id];
  return p ? p.name?.trim() || `@${p.username}` : 'Someone';
};

export type LiveDoc = {
  session: LiveSession | null;
  content: LiveContent | null;
  status: LiveStatus;
  problem: string;
  peers: LivePeer[];
  teamId: string | null;
  /** After this phone changed the doc straight through `session.doc`: read it again. */
  changed: () => void;
  write: (c: LiveContent) => void;
  setCaret: (c: LiveCaret | null) => void;
  undo: (redo: boolean) => void;
};

/** Opens a live doc while `id` is set, and keeps it current as teammates edit. */
export function useLiveDoc(id: string | null): LiveDoc {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [content, setContent] = useState<LiveContent | null>(null);
  const [status, setStatus] = useState<LiveStatus>('opening');
  const [problem, setProblem] = useState('');
  const [peers, setPeers] = useState<LivePeer[]>([]);
  const [teamId, setTeamId] = useState<string | null>(null);
  const ref = useRef<LiveSession | null>(null);

  useEffect(() => {
    if (!id) return;
    let s: LiveSession | null = null;
    let dead = false;
    setContent(null);
    setStatus('opening');
    setProblem('');
    setPeers([]);
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const me = data.session?.user.id;
      if (!me || dead) return;
      // Everyone in the team, for colours every device agrees on (offline: just from their ids).
      let members: string[] = [me];
      try {
        const { data: row } = await supabase.from('team_docs').select('team_id').eq('id', id).maybeSingle();
        if (row?.team_id) {
          setTeamId(row.team_id as string);
          const { data: m } = await supabase.from('team_members').select('user_id').eq('team_id', row.team_id);
          if (m?.length) members = m.map((r) => r.user_id as string);
        }
        await profilesById(members);
      } catch {
        /* offline: the doc still opens from this phone's copy */
      }
      if (dead) return;
      s = new LiveSession({ supabase, id, me: { id: me, name: nameOf(me) }, store, colors: memberColors(members) });
      ref.current = s;
      setSession(s);
      s.on((what) => {
        if (!s || dead) return;
        if (what === 'content') setContent(s.content());
        else if (what === 'status') {
          setStatus(s.status);
          setProblem(s.problem);
        } else {
          const missing = s.peers.filter((p) => !people.getState().byId[p.user]).map((p) => p.user);
          if (missing.length) void profilesById(missing).catch(() => {});
          setPeers(s.peers);
        }
      });
      await s.start();
      if (!dead) {
        setContent(s.content());
        setStatus(s.status);
        setProblem(s.problem);
      }
    })();
    return () => {
      dead = true;
      ref.current = null;
      setSession(null);
      void s?.close();
    };
  }, [id]);

  return {
    session,
    content,
    status,
    problem,
    peers,
    teamId,
    changed: useCallback(() => ref.current && setContent(ref.current.content()), []),
    write: useCallback((c: LiveContent) => {
      ref.current?.write(c);
      if (ref.current) setContent(ref.current.content());
    }, []),
    setCaret: useCallback((c: LiveCaret | null) => ref.current?.setCaret(c), []),
    undo: useCallback((redo: boolean) => {
      ref.current?.undoRedo(redo);
      if (ref.current) setContent(ref.current.content());
    }, []),
  };
}

/** Two letters for someone's dot. */
export const initials = (name: string) =>
  name
    .replace(/^@/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';
