import { CircleCheck, CircleDashed, Mic, Square } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/components/Button';
import { clearNotice, startNotes, stopNotes, useNotetaker } from '@/lib/notetaker';
import { supabase } from '@/lib/supabase';

type Block = { id: string; type: 'h' | 'p' | 'li' | 'todo'; text: string; done?: boolean };
type Note = { id: string; title: string; summary?: string; startedAt: number; endedAt?: number; blocks?: Block[]; source?: string; status?: string };

const when = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(Date.now() - 864e5);
  const day = d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === yesterday.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
};
const length = (n: Note) => (n.endedAt && n.endedAt > n.startedAt ? `${Math.max(1, Math.round((n.endedAt - n.startedAt) / 60000))} min` : '');
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};

/** **bold** marks drawn as bold. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*/);
  return <>{parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <span key={i}>{p}</span>))}</>;
}

export function useTicker(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** The recorder's state, a list of your notes (the same ones as on your iPhone), and the one you picked. */
export function Notes({ reloadKey }: { reloadKey: number }) {
  const nt = useNotetaker();
  const now = useTicker(nt.phase === 'recording');
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('notes').select('id, data').eq('deleted', false).order('started_at', { ascending: false }).limit(200);
    if (error) {
      setProblem('Couldn’t load your notes. Check your connection.');
      setNotes((n) => n ?? []);
      return;
    }
    setProblem('');
    const list = (data ?? []).map((r) => r.data as Note).filter((n) => n && typeof n === 'object' && n.status !== 'listening');
    setNotes(list);
  }, []);
  useEffect(() => {
    void load();
  }, [load, reloadKey]);
  useEffect(() => {
    if (nt.ready) setPicked(nt.ready.id);
  }, [nt.ready]);

  const note = notes?.find((n) => n.id === picked) ?? null;

  return (
    <div className="notes">
      <div className="notes-list">
        <div className="notes-head">
          <h1>Notes</h1>
          {nt.phase === 'idle' && (
            <Button kind="primary" onClick={() => void startNotes('Tentey', false)}>
              <Mic size={15} /> Take notes
            </Button>
          )}
        </div>
        <p className="sub">Every meeting, written up with its action items. The same notes as on your iPhone.</p>

        {nt.phase !== 'idle' && (
          <div className={`rec-card ${nt.phase}`}>
            <span className="rec-dot" />
            <div className="rec-text">
              <b>{nt.phase === 'finishing' ? 'Writing your notes…' : nt.phase === 'starting' ? 'Getting ready…' : 'Taking notes'}</b>
              <span>
                {nt.phase === 'recording'
                  ? `${clock(now - nt.startedAt)}${nt.app && nt.app !== 'Tentey' ? ` · ${nt.app}` : ''} · Stops when the meeting ends`
                  : nt.phase === 'finishing'
                    ? 'This takes about a minute. You can close the window.'
                    : 'Starting the microphone.'}
              </span>
            </div>
            {nt.phase === 'recording' && (
              <Button kind="secondary" onClick={() => void stopNotes()}>
                <Square size={12} fill="currentColor" /> Stop
              </Button>
            )}
          </div>
        )}
        {nt.error && (
          <div className="note-problem" role="alert">
            <span>{nt.error}</span>
            <button className="link" onClick={clearNotice}>
              Dismiss
            </button>
          </div>
        )}
        {problem && <p className="note-problem">{problem}</p>}

        <div className="note-items">
          {notes === null
            ? [0, 1, 2, 3].map((i) => <div key={i} className="note-item skeleton" />)
            : notes.map((n) => (
                <button key={n.id} className={`note-item ${picked === n.id ? 'on' : ''}`} onClick={() => setPicked(n.id)}>
                  <b>{n.title || 'Untitled'}</b>
                  <span className="note-meta">
                    {when(n.startedAt)}
                    {length(n) && ` · ${length(n)}`}
                  </span>
                  {n.summary && <span className="note-sum">{n.summary.replace(/\*\*/g, '')}</span>}
                </button>
              ))}
          {notes?.length === 0 && !problem && (
            <div className="notes-empty">
              <b>No notes yet</b>
              <p>Start a meeting on Zoom, Teams, Meet or any call and Tentey takes notes by itself. Or press Take notes.</p>
            </div>
          )}
        </div>
      </div>

      <article className="note-read">
        {note ? (
          <div className="note-body" key={note.id}>
            <p className="note-when">
              {when(note.startedAt)}
              {length(note) && ` · ${length(note)}`}
            </p>
            <h2>{note.title || 'Untitled'}</h2>
            {note.summary && (
              <p className="note-summary">
                <Rich text={note.summary} />
              </p>
            )}
            {(note.blocks ?? []).map((b) =>
              b.type === 'h' ? (
                <h3 key={b.id}>
                  <Rich text={b.text} />
                </h3>
              ) : b.type === 'li' ? (
                <p key={b.id} className="bl li">
                  <Rich text={b.text} />
                </p>
              ) : b.type === 'todo' ? (
                <p key={b.id} className={`bl todo ${b.done ? 'done' : ''}`}>
                  {b.done ? <CircleCheck size={15} /> : <CircleDashed size={15} />}
                  <span>
                    <Rich text={b.text} />
                  </span>
                </p>
              ) : (
                <p key={b.id} className="bl">
                  <Rich text={b.text} />
                </p>
              ),
            )}
          </div>
        ) : (
          <div className="note-none">
            <span className="tile">
              <Mic size={20} strokeWidth={1.75} />
            </span>
            <b>Tentey listens when your meetings start</b>
            <p>When Zoom, Teams, Meet or another call starts using your microphone, Tentey takes notes in the background and writes them up when the call ends. You get a notification each time.</p>
          </div>
        )}
      </article>
    </div>
  );
}
