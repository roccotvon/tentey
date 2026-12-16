import { useEffect, useState } from 'react';

import { Button } from '@/components/Button';
import { ShareChoice } from '@/components/ShareChoice';
import { loadPrefs, savePrefs } from '@/lib/prefs';

/** Who you're signed in as, the AI answer from setup, and signing out. */
export function Account({ userId, name, handle, email, onSignOut }: { userId: string; name: string; handle: string; email: string; onSignOut: () => void }) {
  const [ai, setAi] = useState(() => loadPrefs(userId).aiConsent === true);
  const toggle = () => {
    savePrefs(userId, { aiConsent: !ai });
    setAi(!ai);
  };
  const [nt, setNt] = useState<{ autoNotes: boolean; openAtLogin: boolean } | null>(null);
  useEffect(() => {
    void window.tentey.notes.prefs().then(setNt);
    return window.tentey.notes.on('notes:prefs', (p) => setNt(p as { autoNotes: boolean; openAtLogin: boolean }));
  }, []);
  const flip = (k: 'autoNotes' | 'openAtLogin') => nt && void window.tentey.notes.setPrefs({ [k]: !nt[k] }).then(setNt);
  return (
    <div className="pane-inner">
      <h1>Account</h1>
      <p className="sub">The same account as Tentey on your iPhone.</p>

      <p className="group-label">Profile</p>
      <div className="group">
        <div className="row">
          <div className="label">
            <b>Name</b>
          </div>
          <span className="value">{name || 'Not set'}</span>
        </div>
        <div className="row">
          <div className="label">
            <b>Username</b>
          </div>
          <span className="value">{handle || 'Not set'}</span>
        </div>
        <div className="row">
          <div className="label">
            <b>Email</b>
          </div>
          <span className="value">{email}</span>
        </div>
      </div>

      <p className="group-label">Meetings</p>
      <div className="group">
        <div className="row">
          <div className="label">
            <b>Take notes when a meeting starts</b>
            <span>When Zoom, Teams, Meet or another call starts using your microphone, Tentey records in the background and writes the notes when it ends. A notification tells you each time.</span>
          </div>
          <button className={`switch ${nt?.autoNotes ? 'on' : ''}`} role="switch" aria-checked={!!nt?.autoNotes} aria-label="Take notes when a meeting starts" disabled={!nt} onClick={() => flip('autoNotes')} />
        </div>
        <div className="row">
          <div className="label">
            <b>Open Tentey when you sign in</b>
            <span>Starts quietly in the {window.tentey.platform === 'darwin' ? 'menu bar' : 'tray'}, so it’s ready for your first meeting.</span>
          </div>
          <button className={`switch ${nt?.openAtLogin ? 'on' : ''}`} role="switch" aria-checked={!!nt?.openAtLogin} aria-label="Open Tentey when you sign in" disabled={!nt} onClick={() => flip('openAtLogin')} />
        </div>
      </div>

      <p className="group-label">Privacy</p>
      <div className="group">
        <div className="row">
          <div className="label">
            <b>Tentey’s AI</b>
            <span>Notes, answers and replies, written by our AI provider xAI. It doesn’t train on your data.</span>
          </div>
          <button className={`switch ${ai ? 'on' : ''}`} role="switch" aria-checked={ai} aria-label="Tentey’s AI" onClick={toggle} />
        </div>
        <div className="row column">
          <div className="label">
            <b>Who can find a time with you</b>
            <span>They see when you’re busy, from Tentey on your iPhone. Never what it is.</span>
          </div>
          <ShareChoice userId={userId} />
        </div>
        <div className="row">
          <div className="label">
            <b>Signed-in session</b>
            <span>Kept encrypted by {window.tentey.platform === 'darwin' ? 'your Mac’s Keychain' : 'Windows, under your account'}. Signing out removes it.</span>
          </div>
        </div>
      </div>

      <div style={{ marginTop: 28 }}>
        <Button kind="secondary" onClick={onSignOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}
