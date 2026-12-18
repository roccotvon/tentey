/**
 * Live team docs on the desktop: a page or sheet shared into a team that everyone in it edits at
 * once (see lib/live for how). This file joins that to the app: who you are, your teams' colours,
 * this computer's copy, sharing, and the team docs list.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { displayName, personById, profilesById } from '@/lib/chats';
import { memberColors, pageFromNote, snapshotOf, type LiveContent } from '@/lib/live/model';
import { createLiveDoc, listLiveDocs, LiveSession, LiveUnavailable, type LiveCaret, type LiveDocRow, type LivePeer, type LiveStatus, type LiveStore } from '@/lib/live/session';
import { supabase } from '@/lib/supabase';
import { shareToTeam, type Snapshot, type Team } from '@/lib/teams';

export type { LiveCaret, LivePeer, LiveStatus };
export { pageFromNote };

/** This computer's copy of each live doc, so it opens at once and offline. */
const store: LiveStore = {
  get: (k) => localStorage.getItem(k),
  set: (k, v) => localStorage.setItem(k, v),
  remove: (k) => localStorage.removeItem(k),
};

/* ---------- which local docs became live ---------- */

const LINKS = 'tentey.liveLinks';
type Links = Record<string, { doc: string; team: string }>;
const readLinks = (): Links => {
  try {
    return JSON.parse(localStorage.getItem(LINKS) ?? '{}') as Links;
  } catch {
    return {};
  }
};
/** The live doc a page, sheet or note on this computer was shared as, if it was. */
export const liveLinkOf = (localId: string) => readLinks()[localId] ?? null;
function link(localId: string, doc: string, team: string) {
  localStorage.setItem(LINKS, JSON.stringify({ ...readLinks(), [localId]: { doc, team } }));
  window.dispatchEvent(new Event('tentey:live-docs'));
}

/* ---------- sharing ---------- */

/**
 * Shares a page, sheet or note into a team as a live doc and posts its card in the chat. Without
 * the database upgrade it posts the card alone, as before (a snapshot). Returns the live doc's id.
 */
export async function shareLive(team: Team, channelId: string | null, content: LiveContent, localId: string, body: string, snapshot?: Snapshot | null): Promise<string | null> {
  let doc: string | null = null;
  try {
    doc = await createLiveDoc(supabase, team.id, content, localId);
  } catch (e) {
    if (!(e instanceof LiveUnavailable)) throw e;
  }
  const snap = snapshotOf(content);
  const note: Snapshot = {
    ...(snapshot ?? { id: `doc-${localId}`, kind: 'other', startedAt: Date.now() }),
    title: snap.title,
    summary: snapshot?.summary || snap.summary,
    blocks: snapshot?.blocks ?? snap.blocks,
    ...(doc ? { doc, docKind: content.kind } : {}),
  };
  await shareToTeam(team.id, channelId, note, body);
  if (doc) link(localId, doc, team.id);
  return doc;
}

/* ---------- the team docs list ---------- */

/** Live docs in your teams, newest first; updates when one is shared, renamed or deleted. */
export function useTeamDocs(teams: Team[] | null): LiveDocRow[] | null {
  const [rows, setRows] = useState<LiveDocRow[] | null>(null);
  const ids = (teams ?? []).map((t) => t.id).join(',');
  const load = useCallback(async () => {
    if (!ids) return setRows([]);
    try {
      setRows(await listLiveDocs(supabase, ids.split(',')));
    } catch {
      setRows((r) => r ?? []);
    }
  }, [ids]);
  useEffect(() => {
    void load();
    const ch = supabase
      .channel(`team-docs:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_docs' }, () => void load())
      .subscribe();
    const again = () => void load();
    window.addEventListener('tentey:live-docs', again);
    window.addEventListener('focus', again);
    return () => {
      void supabase.removeChannel(ch);
      window.removeEventListener('tentey:live-docs', again);
      window.removeEventListener('focus', again);
    };
  }, [load]);
  return rows;
}

/* ---------- one open live doc ---------- */

export type LiveDoc = {
  content: LiveContent | null;
  status: LiveStatus;
  problem: string;
  peers: LivePeer[];
  write: (c: LiveContent) => void;
  setCaret: (c: LiveCaret | null) => void;
  undo: (redo: boolean) => void;
};

/**
 * Opens a live doc while `id` is set. Someone else's change redraws the editor straight away
 * (flushSync), before the next key you press is read, so the editor never works from an old copy.
 */
export function useLiveDoc(id: string | null, team: Team | null): LiveDoc {
  const [content, setContent] = useState<LiveContent | null>(null);
  const [status, setStatus] = useState<LiveStatus>('opening');
  const [problem, setProblem] = useState('');
  const [peers, setPeers] = useState<LivePeer[]>([]);
  const session = useRef<LiveSession | null>(null);
  const members = team?.members.join(',') ?? '';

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
      const ids = members ? members.split(',') : [me];
      await profilesById(ids).catch(() => {});
      if (dead) return;
      s = new LiveSession({ supabase, id, me: { id: me, name: displayName(personById(me)) }, store, colors: memberColors(ids) });
      session.current = s;
      s.on((what) => {
        if (!s || dead) return;
        if (what === 'content') flushSync(() => setContent(s!.content()));
        else if (what === 'status') {
          setStatus(s.status);
          setProblem(s.problem);
        } else {
          // Someone new may not be in the profile cache yet.
          const missing = s.peers.filter((p) => !personById(p.user)).map((p) => p.user);
          if (missing.length) void profilesById(missing);
          setPeers(s.peers);
        }
      });
      await s.start();
      if (!dead) setContent(s.content());
    })();
    return () => {
      dead = true;
      session.current = null;
      void s?.close();
    };
  }, [id, members]);

  return {
    content,
    status,
    problem,
    peers,
    write: useCallback((c: LiveContent) => {
      session.current?.write(c);
      setContent(c);
    }, []),
    setCaret: useCallback((c: LiveCaret | null) => session.current?.setCaret(c), []),
    undo: useCallback((redo: boolean) => session.current?.undoRedo(redo), []),
  };
}

/** Two letters for someone's dot: their initials. */
export const initials = (name: string) =>
  name
    .replace(/^@/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';
