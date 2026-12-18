import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/Button';
import { GoogleConnections } from '@/components/GoogleConnections';
import { getWidth, READ, READ_PRESETS, setWidth } from '@/components/PaneGrip';
import { PersonMark } from '@/components/PersonMark';
import { ShareChoice } from '@/components/ShareChoice';
import { setMyPhoto, type Profile } from '@/lib/account';
import { knowPerson } from '@/lib/chats';
import { alertPrefs, type AlertPrefs, paused, setAlertPrefs, tryAlert, useInbox } from '@/lib/inbox';
import { savePrefs, usePrefs } from '@/lib/prefs';
import { shrinkPhoto } from '@/lib/teams';

type NotesPrefs = { autoNotes: boolean; autoStart: boolean; openAtLogin: boolean; remind: number };

/** A choice of a few, side by side. */
function Choice<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: { v: T; label: string }[]; onPick: (v: T) => void }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} type="button" role="radio" aria-checked={o.v === value} className={o.v === value ? 'on' : ''} onClick={() => onPick(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Tomorrow at 8 in the morning, for "Pause until tomorrow". */
function tomorrowMorning(): number {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d.getTime();
}

/** What reaches you from chats and meetings, and how. */
function Notifications({ nt, setNotes }: { nt: NotesPrefs | null; setNotes: (p: Partial<NotesPrefs>) => void }) {
  useInbox();
  const p = alertPrefs();
  const flip = (k: keyof Omit<AlertPrefs, 'pauseUntil'>) => setAlertPrefs({ [k]: !p[k] });
  const sw = (k: keyof Omit<AlertPrefs, 'pauseUntil'>, label: string, help: string) => (
    <div className="row" key={k}>
      <div className="label">
        <b>{label}</b>
        <span>{help}</span>
      </div>
      <button className={`switch ${p[k] ? 'on' : ''}`} role="switch" aria-checked={p[k]} aria-label={label} onClick={() => flip(k)} />
    </div>
  );
  const isPaused = paused();
  const pauseLabel = isPaused ? `Paused until ${new Date(p.pauseUntil).toLocaleString([], new Date(p.pauseUntil).toDateString() === new Date().toDateString() ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : '';
  return (
    <>
      <p className="group-label">Notifications</p>
      <div className="group">
        {sw('dms', 'Direct messages', 'Every message someone sends you.')}
        {sw('mentions', 'Mentions and replies', 'When someone writes your @username, @everyone, or replies to something you wrote.')}
        {sw('tasks', 'Tasks for you', 'When someone gives you a task in a chat, or the Tasks agent names you.')}
        {sw('agents', 'Agents answering you', 'When an agent you called in a chat has replied.')}
        {sw('teams', 'Team messages', 'Everything else in teams and channels whose bell is set to Every message. Teams start on Mentions; change it from the bell at the top of each team.')}
        <div className="row column">
          <div className="label">
            <b>Before meetings</b>
            <span>A card in the corner as a meeting on your Google Calendar is about to start, with Join and Take notes. Only real meetings: ones with other people or a call link, not focus time or events you declined.</span>
          </div>
          <Choice
            label="Before meetings"
            value={nt?.remind ?? 1}
            options={[
              { v: 0, label: 'Off' },
              { v: 1, label: '1 min before' },
              { v: 5, label: '5 min' },
              { v: 10, label: '10 min' },
            ]}
            onPick={(v) => setNotes({ remind: v })}
          />
        </div>
      </div>

      <p className="group-label">How they reach you</p>
      <div className="group">
        {sw('sound', 'Sound', 'A soft chime for things for you. Team messages are always silent.')}
        {sw('preview', 'Show what messages say', 'Off shows only who wrote and where, for when others can see your screen.')}
        {sw('meetings', 'Hold during meetings', 'While Tentey takes notes, messages wait. When the meeting ends you get one summary of what came in.')}
        <div className="row column">
          <div className="label">
            <b>Pause notifications</b>
            <span>{isPaused ? `${pauseLabel}. Messages still count as unread.` : 'Nothing pops up or makes a sound until the time you pick. Messages still count as unread.'}</span>
          </div>
          <Choice
            label="Pause notifications"
            value={isPaused ? 'on' : 'off'}
            options={[
              { v: 'off', label: 'Off' },
              { v: 'hour', label: '1 hour' },
              { v: 'evening', label: '3 hours' },
              { v: 'tomorrow', label: 'Until tomorrow' },
              ...(isPaused ? [{ v: 'on', label: 'Paused' }] : []),
            ]}
            onPick={(v) =>
              setAlertPrefs({ pauseUntil: v === 'off' ? 0 : v === 'hour' ? Date.now() + 3_600_000 : v === 'evening' ? Date.now() + 3 * 3_600_000 : v === 'tomorrow' ? tomorrowMorning() : p.pauseUntil })
            }
          />
        </div>
        <div className="row">
          <div className="label">
            <b>Try it</b>
            <span>Shows one now: a card in the corner while Tentey is in front, a notification while it isn’t. If nothing shows, check Tentey in {window.tentey.platform === 'darwin' ? 'System Settings, Notifications' : 'Windows Settings, System, Notifications'}.</span>
          </div>
          <Button kind="secondary" onClick={tryAlert}>
            Send a test
          </Button>
        </div>
      </div>
    </>
  );
}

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

/** Your picture: choose one (made a square 256 px JPEG, as the iPhone does) or remove it. Shows on every device. */
function ProfilePhoto({ name, photo, onProfile }: { name: string; photo: string | null; onProfile: (p: Profile) => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function change(next: () => Promise<string | null>) {
    setBusy(true);
    setProblem('');
    try {
      const p = await setMyPhoto(await next());
      knowPerson(p);
      onProfile(p);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t change your picture.');
    }
    setBusy(false);
  }
  return (
    <div className="row">
      <PersonMark className="avatar profile-photo" photo={photo} fallback={(name || '?').replace(/^@/, '').trim()[0]?.toUpperCase()} />
      <div className="label">
        <b>Photo</b>
        <span className={problem ? 'error' : undefined}>{problem || 'Shows next to your name in chats and teams, here and on your iPhone.'}</span>
      </div>
      {photo && (
        <Button kind="quiet" disabled={busy} onClick={() => void change(async () => null)}>
          Remove
        </Button>
      )}
      <Button kind="secondary" busy={busy} onClick={() => pick.current?.click()}>
        {photo ? 'Change' : 'Choose a photo'}
      </Button>
      <input
        ref={pick}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void change(() => shrinkPhoto(file));
        }}
      />
    </div>
  );
}

/** Who you're signed in as, the AI answer from setup, and signing out. */
export function Account({
  userId,
  name,
  handle,
  email,
  photo,
  onProfile,
  onSignOut,
}: {
  userId: string;
  name: string;
  handle: string;
  email: string;
  photo: string | null;
  onProfile: (p: Profile) => void;
  onSignOut: () => void;
}) {
  const ai = usePrefs(userId).aiConsent === true;
  const toggle = () => savePrefs(userId, { aiConsent: !ai });
  const [nt, setNt] = useState<NotesPrefs | null>(null);
  useEffect(() => {
    void window.tentey.notes.prefs().then((p) => setNt(p as NotesPrefs));
    return window.tentey.notes.on('notes:prefs', (p) => setNt(p as NotesPrefs));
  }, []);
  const setNotes = (p: Partial<NotesPrefs>) => void window.tentey.notes.setPrefs(p).then((x) => setNt(x as NotesPrefs));
  const flip = (k: 'autoNotes' | 'autoStart' | 'openAtLogin') => nt && setNotes({ [k]: !nt[k] });
  return (
    <div className="pane-inner">
      <h1>Account</h1>
      <p className="sub">The same account as Tentey on your iPhone.</p>

      <p className="group-label">Profile</p>
      <div className="group">
        <ProfilePhoto name={name || handle} photo={photo} onProfile={onProfile} />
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
            <b>Always take notes</b>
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
      </div>

      <Notifications nt={nt} setNotes={setNotes} />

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
