import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';

import { type Action, SearchPalette } from '@/components/SearchPalette';
import { Shortcuts } from '@/components/Shortcuts';
import { NewTeam } from '@/components/NewTeam';
import { Sidebar } from '@/components/Sidebar';
import { Toasts } from '@/components/Toasts';
import { cachedProfile, myProfile, type Profile } from '@/lib/account';
import { setConnectHint } from '@/lib/connections';
import { send, typing, useCommands } from '@/lib/commands';
import { startInbox } from '@/lib/inbox';
import { Presence } from '@/lib/motion';
import { PANES, type PaneId } from '@/lib/nav';
import { listen, setAccount, toggleNotes, useNotetaker } from '@/lib/notetaker';
import { loadPrefs } from '@/lib/prefs';
import { signOut, supabase } from '@/lib/supabase';
import { Onboarding } from '@/onboarding/Onboarding';
import { Account } from '@/views/Account';
import { Ask } from '@/views/Ask';
import { Chats } from '@/views/Chats';
import { Docs } from '@/views/Docs';
import { Home } from '@/views/Home';
import { Notes } from '@/views/Notes';
import { Pane } from '@/views/Pane';
import { Schedule } from '@/views/Schedule';

type View = PaneId | 'account';

/**
 * Signed out, or not set up on this computer yet: onboarding. Then the app: a sidebar of panes
 * that fade into each other (only opacity changes, so nothing slides or jumps) and Ctrl/⌘+K search.
 */
export function App() {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [setupFor, setSetupFor] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [view, setView] = useState<View>('home');
  const [searching, setSearching] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  /** The team open in Chats (picked in the sidebar), and the New team sheet: closed, open, or joining by an invite code. */
  const [team, setTeam] = useState<string | null>(null);
  const [teamSheet, setTeamSheet] = useState<{ code: string } | null>(null);
  const [joinCode, setJoinCode] = useState<string | null>(null);
  const recording = useNotetaker().phase === 'recording';
  const [notesKey, setNotesKey] = useState(0);
  /** A note asked for from Home or Ask, for Notes to open. */
  const [noteAsked, setNoteAsked] = useState<{ id: string; at: number } | null>(null);
  const openNote = useCallback((id: string) => {
    setNoteAsked({ id, at: Date.now() });
    setView('notes');
  }, []);

  // Someone who finished setup on this computer goes straight in, with their profile from the
  // last visit on screen at once; a fresh copy is fetched behind it.
  const admit = (s: Session | null) => {
    const id = s?.user.id;
    if (id && loadPrefs(id).onboarded) {
      setSetupFor(id);
      setProfile((p) => p ?? cachedProfile(id));
    }
  };

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      admit(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;
  const inApp = !!userId && setupFor === userId;

  useEffect(() => {
    if (!userId) {
      setSetupFor(null);
      setProfile(null);
      setView('home');
      setSearching(false);
    }
  }, [userId]);
  useEffect(() => {
    if (inApp) void myProfile().then(setProfile).catch(() => {});
  }, [inApp]);

  // The background note-taker: who to save notes for, and the tray and meeting watcher's requests.
  const displayName = profile?.name?.trim() ?? '';
  useEffect(() => {
    setAccount(inApp && userId ? userId : '', displayName, () => setNotesKey((k) => k + 1));
  }, [inApp, userId, displayName]);
  useEffect(() => (inApp ? listen() : undefined), [inApp]);

  const finishSetup = useCallback(() => setSetupFor(session?.user.id ?? null), [session?.user.id]);
  const leave = useCallback(() => void signOut(), []);
  const go = useCallback((v: View) => setView(v), []);

  const viewRef = useRef<View>(view);
  viewRef.current = view;
  // An invite link (tentey://join/<code>, from tentey.com/join) can arrive before you're signed in;
  // it waits, and opens Join a team once you're in.
  useEffect(
    () =>
      window.tentey.onNav((v) => {
        if (v.startsWith('join:')) setJoinCode(v.slice(5));
      }),
    [],
  );
  useEffect(() => {
    if (!inApp || !joinCode) return;
    setSearching(false);
    setTeamSheet({ code: joinCode });
    setJoinCode(null);
  }, [inApp, joinCode]);
  const openTeam = useCallback((id: string) => {
    setTeamSheet(null);
    setTeam(id);
    setView('chats');
  }, []);
  const newTeam = useCallback(() => {
    setSearching(false);
    setTeamSheet({ code: '' });
  }, []);

  // Where a notification or a card in the corner leads: a screen, or one chat ("chat:team:channel:dm|team").
  const goTo = useCallback((v: string) => {
    if (v.startsWith('chat:')) {
      const [, teamId, channelId, kind] = v.split(':');
      if (!teamId) return setView('chats');
      setSearching(false);
      setView('chats');
      window.dispatchEvent(new CustomEvent('tentey:open-chat', { detail: { teamId, channelId: channelId || null, dm: kind === 'dm' } }));
    } else if (v === 'account' || PANES.some((p) => p.id === v)) setView(v as View);
  }, []);
  useEffect(() => {
    if (!inApp || !userId) return;
    return window.tentey.onNav(goTo);
  }, [inApp, userId, goTo]);
  // Every new message is sorted, counted and, when it should, shown (see lib/inbox).
  const username = profile?.username ?? '';
  useEffect(() => (inApp && userId ? startInbox(userId, username, displayName) : undefined), [inApp, userId, username, displayName]);

  // The command bar's actions, and the shortcuts that do the same. A screen that owns the action
  // (Docs makes pages, Notes makes notes) is shown first, then told.
  const run = useCallback((a: Action) => {
    setSearching(false);
    if (a === 'record') return toggleNotes();
    if (a === 'new-team') return setTeamSheet({ code: '' });
    if (a === 'shortcuts') {
      if (viewRef.current === 'docs') send('docs-keys');
      else setKeysOpen(true);
      return;
    }
    if (a === 'new-note') {
      setView('notes');
      return send('new-note');
    }
    setView('docs');
    send(a);
  }, []);
  // A live team doc's card in a chat opens it in Docs (Docs, always mounted, opens the doc itself).
  useCommands((c) => {
    if (c === 'open-live-doc') setView('docs');
  });
  const openDoc = useCallback((id: string) => {
    setView('docs');
    send('open-doc', id);
  }, []);

  // Linear-style keys. With Ctrl/⌘: K the command bar, 1 to 6 a screen, N something new (a page in
  // Docs, a note elsewhere), Shift+N a sheet, Shift+R start or stop taking notes, / the shortcuts.
  // On their own, when you're not typing: G then a screen's letter, / the command bar, ? the shortcuts.
  useEffect(() => {
    if (!inApp) return;
    const GO: Record<string, View> = { h: 'home', c: 'chats', d: 'docs', n: 'notes', a: 'ask', s: 'schedule' };
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (k === 'k' && !e.shiftKey) {
          e.preventDefault();
          setSearching((s) => !s);
        } else if (/^[1-6]$/.test(k) && !e.shiftKey) {
          e.preventDefault();
          setSearching(false);
          setView(PANES[Number(k) - 1]!.id);
        } else if (k === 'n') {
          e.preventDefault();
          run(e.shiftKey ? 'new-sheet' : viewRef.current === 'docs' ? 'new-page' : 'new-note');
        } else if (k === 'r' && e.shiftKey) {
          e.preventDefault();
          run('record');
        } else if (k === '/' && !e.shiftKey && viewRef.current !== 'docs') {
          e.preventDefault();
          setKeysOpen((o) => !o);
        }
        return;
      }
      if (typing(e)) return;
      const chord = g && Date.now() - g < 1200;
      g = 0;
      if (chord && GO[k]) {
        e.preventDefault();
        setView(GO[k]);
      } else if (k === 'g' && !e.shiftKey) {
        g = Date.now();
      } else if (e.key === '/') {
        e.preventDefault();
        setSearching(true);
      } else if (e.key === '?') {
        e.preventDefault();
        run('shortcuts');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inApp, run]);

  if (!ready) return null;
  if (!inApp) return <Onboarding session={session} onDone={finishSetup} />;

  const email = session?.user.email ?? '';
  setConnectHint(email); // just remembers the address for Google's sign-in page
  const name = profile?.name?.trim() ?? '';
  const handle = profile?.username ? `@${profile.username}` : email;

  return (
    <div className="shell">
      <Sidebar pane={view} onPick={go} onSearch={() => setSearching(true)} name={name} handle={handle} photo={profile?.photo} team={team} onTeam={openTeam} onNewTeam={newTeam} />
      <main className="main">
        <div className="main-top drag" />
        {PANES.map(({ id }) => (
          <section key={id} className={`pane fade ${id === 'schedule' || id === 'notes' || id === 'ask' || id === 'chats' || id === 'docs' ? 'wide' : ''} ${view === id ? '' : 'off'}`} aria-hidden={view !== id}>
            {id === 'schedule' ? (
              <Schedule userId={userId!} me={profile?.username ?? ''} active={view === 'schedule'} />
            ) : id === 'notes' ? (
              <Notes reloadKey={notesKey + (view === 'notes' ? 1 : 0)} asked={noteAsked} active={view === 'notes'} />
            ) : id === 'home' ? (
              <Home userId={userId!} first={name.split(/\s+/)[0] ?? ''} onGo={go} reloadKey={notesKey + (view === 'home' ? 1 : 0)} onOpenNote={openNote} />
            ) : id === 'chats' ? (
              <Chats userId={userId!} me={profile?.username ?? ''} active={view === 'chats'} onGo={go} team={team} onTeam={setTeam} onNewTeam={newTeam} />
            ) : id === 'docs' ? (
              <Docs active={view === 'docs'} />
            ) : id === 'ask' ? (
              <Ask userId={userId!} active={view === 'ask'} onGo={go} onOpenNote={openNote} />
            ) : (
              <Pane id={id} />
            )}
          </section>
        ))}
        <section className={`pane fade ${view === 'account' ? '' : 'off'}`} aria-hidden={view !== 'account'}>
          <Account userId={userId!} name={name} handle={profile?.username ? `@${profile.username}` : ''} email={email} photo={profile?.photo ?? null} onProfile={setProfile} onSignOut={leave} />
        </section>
      </main>
      <SearchPalette open={searching} recording={recording} onClose={() => setSearching(false)} onGo={go} onRun={run} onOpenNote={openNote} onOpenDoc={openDoc} onOpenTeam={openTeam} onSignOut={leave} />
      <Presence show={!!teamSheet} className="team-float">
        {teamSheet && <NewTeam key={teamSheet.code} code={teamSheet.code} onClose={() => setTeamSheet(null)} onOpen={openTeam} />}
      </Presence>
      <Toasts onGo={goTo} />
      <Presence show={keysOpen} className="keys-float">
        <Shortcuts kind="app" onClose={() => setKeysOpen(false)} />
      </Presence>
    </div>
  );
}
