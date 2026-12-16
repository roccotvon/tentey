import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';

import { SearchPalette } from '@/components/SearchPalette';
import { Sidebar } from '@/components/Sidebar';
import { cachedProfile, myProfile, type Profile } from '@/lib/account';
import { PANES, type PaneId } from '@/lib/nav';
import { loadPrefs } from '@/lib/prefs';
import { signOut, supabase } from '@/lib/supabase';
import { Onboarding } from '@/onboarding/Onboarding';
import { Account } from '@/views/Account';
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

  const finishSetup = useCallback(() => setSetupFor(session?.user.id ?? null), [session?.user.id]);
  const leave = useCallback(() => void signOut(), []);
  const go = useCallback((v: View) => setView(v), []);

  // Ctrl/⌘+K searches, Ctrl/⌘+1…6 picks a pane.
  useEffect(() => {
    if (!inApp) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k') {
        e.preventDefault();
        setSearching((s) => !s);
      } else if (/^[1-6]$/.test(k)) {
        e.preventDefault();
        setSearching(false);
        setView(PANES[Number(k) - 1]!.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inApp]);

  if (!ready) return null;
  if (!inApp) return <Onboarding session={session} onDone={finishSetup} />;

  const email = session?.user.email ?? '';
  const name = profile?.name?.trim() ?? '';
  const handle = profile?.username ? `@${profile.username}` : email;

  return (
    <div className="shell">
      <Sidebar pane={view} onPick={go} onSearch={() => setSearching(true)} name={name} handle={handle} />
      <main className="main">
        <div className="main-top drag" />
        {PANES.map(({ id }) => (
          <section key={id} className={`pane fade ${id === 'schedule' ? 'wide' : ''} ${view === id ? '' : 'off'}`} aria-hidden={view !== id}>
            {id === 'schedule' ? <Schedule userId={userId!} me={profile?.username ?? ''} /> : <Pane id={id} first={name.split(/\s+/)[0] ?? ''} onGo={go} />}
          </section>
        ))}
        <section className={`pane fade ${view === 'account' ? '' : 'off'}`} aria-hidden={view !== 'account'}>
          <Account userId={userId!} name={name} handle={profile?.username ? `@${profile.username}` : ''} email={email} onSignOut={leave} />
        </section>
      </main>
      <SearchPalette open={searching} onClose={() => setSearching(false)} onGo={go} onSignOut={leave} />
    </div>
  );
}
