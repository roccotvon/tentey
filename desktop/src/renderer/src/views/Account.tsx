import { useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/Button';
import { GoogleConnections } from '@/components/GoogleConnections';
import { getWidth, READ, READ_PRESETS, setWidth } from '@/components/PaneGrip';
import { ShareChoice } from '@/components/ShareChoice';
import { savePrefs, usePrefs } from '@/lib/prefs';

/** How wide text runs in notes, pages and Ask: a few sizes here, or drag the edge of the text anywhere. */
function TextWidth() {
  const w = useSyncExternalStore(
    (f) => {
      window.addEventListener('tentey:widths', f);
      return () => window.removeEventListener('tentey:widths', f);
    },
    () => getWidth(READ.name, READ.def),
  );
  const near = READ_PRESETS.reduce((a, b) => (Math.abs(b.w - w) < Math.abs(a.w - w) ? b : a));
  return (
    <div className="segmented" role="radiogroup" aria-label="Text width">
      {READ_PRESETS.map((p) => (
        <button key={p.label} type="button" role="radio" aria-checked={p === near} className={p === near ? 'on' : ''} onClick={() => setWidth(READ.name, p.w === READ.def ? null : p.w)}>
          {p.label}
        </button>
      ))}
    </div>
  );
}

/** Who you're signed in as, the AI answer from setup, and signing out. */
export function Account({ userId, name, handle, email, onSignOut }: { userId: string; name: string; handle: string; email: string; onSignOut: () => void }) {
  const ai = usePrefs(userId).aiConsent === true;
  const toggle = () => savePrefs(userId, { aiConsent: !ai });
  const [nt, setNt] = useState<{ autoNotes: boolean; autoStart: boolean; openAtLogin: boolean } | null>(null);
  useEffect(() => {
    void window.tentey.notes.prefs().then(setNt);
    return window.tentey.notes.on('notes:prefs', (p) => setNt(p as { autoNotes: boolean; autoStart: boolean; openAtLogin: boolean }));
  }, []);
  const flip = (k: 'autoNotes' | 'autoStart' | 'openAtLogin') => nt && void window.tentey.notes.setPrefs({ [k]: !nt[k] }).then(setNt);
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

      <p className="group-label">Calendar and email</p>
      <GoogleConnections />

      <p className="group-label">Layout</p>
      <div className="group">
        <div className="row column">
          <div className="label">
            <b>Text width</b>
            <span>How wide notes, pages and Ask run. You can also drag the edge of the text, or the line between a list and what you’re reading. Double-click an edge to put it back.</span>
          </div>
          <TextWidth />
        </div>
        <div className="row">
          <div className="label">
            <b>Column sizes</b>
            <span>Put every list, panel and text width back to how they started.</span>
          </div>
          <Button
            kind="secondary"
            onClick={() => {
              for (const k of Object.keys(localStorage)) if (k.startsWith('tentey.w.')) setWidth(k.slice(9), null);
              localStorage.removeItem('tentey.sideWidth');
              document.documentElement.style.removeProperty('--side-w');
            }}
          >
            Reset
          </Button>
        </div>
      </div>

      <p className="group-label">Meetings</p>
      <div className="group">
        <div className="row">
          <div className="label">
            <b>Ask to take notes when a call starts</b>
            <span>When Zoom, Teams, Meet, Discord or another call starts using your microphone, a small card asks whether to take notes. Nothing is recorded until you say yes.</span>
          </div>
          <button className={`switch ${nt?.autoNotes ? 'on' : ''}`} role="switch" aria-checked={!!nt?.autoNotes} aria-label="Ask to take notes when a call starts" disabled={!nt} onClick={() => flip('autoNotes')} />
        </div>
        <div className="row">
          <div className="label">
            <b>Start notes by itself</b>
            <span>Skips the question: notes start as soon as a call starts using your microphone, and stop when it ends. A pill in the corner shows they’re on, with Stop. Let the people on the call know.</span>
          </div>
          <button className={`switch ${nt?.autoStart ? 'on' : ''}`} role="switch" aria-checked={!!nt?.autoStart} aria-label="Start notes by itself when a call starts" disabled={!nt} onClick={() => flip('autoStart')} />
        </div>
        <div className="row">
          <div className="label">
            <b>Open Tentey when you sign in</b>
            <span>Starts quietly in the {window.tentey.platform === 'darwin' ? 'menu bar' : 'tray'}, so it’s ready for your first meeting.</span>
          </div>
          <button className={`switch ${nt?.openAtLogin ? 'on' : ''}`} role="switch" aria-checked={!!nt?.openAtLogin} aria-label="Open Tentey when you sign in" disabled={!nt} onClick={() => flip('openAtLogin')} />
        </div>
        <div className="row">
          <div className="label">
            <b>Notifications</b>
            <span>New messages, a call starting, and your notes being ready. If nothing shows, check Tentey in {window.tentey.platform === 'darwin' ? 'System Settings, Notifications' : 'Windows Settings, System, Notifications'}.</span>
          </div>
          <Button kind="secondary" onClick={() => window.tentey.notify('Notifications are on', 'This is how Tentey lets you know about messages and meetings.', 'account')}>
            Send a test
          </Button>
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
