import { CircleCheck, CircleDashed, Mic, MonitorSpeaker } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { FollowUp } from '@/components/FollowUp';
import { PaneGrip, ReadGrips } from '@/components/PaneGrip';
import { RecordSwitch } from '@/components/RecordSwitch';
import { clearNotice, clock, levels, setLive, useNotetaker, useTicker } from '@/lib/notetaker';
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

/** **bold** marks drawn as bold. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*/);
  return <>{parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <span key={i}>{p}</span>))}</>;
}

/** The recorder's state, a list of your notes (the same ones as on your iPhone), and the one you picked. */
export function Notes({ reloadKey }: { reloadKey: number }) {
  const nt = useNotetaker();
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
      <PaneGrip name="notes-list" def={340} min={260} max={560} label="Resize the notes list" />
      <div className="notes-list">
        <div className="notes-head">
          <h1>Notes</h1>
        </div>
        <p className="sub">Every meeting, written up with its action items. The same notes as on your iPhone.</p>

        <div className="notes-rec">
          <RecordSwitch />
        </div>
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
        {nt.phase !== 'idle' ? (
          <LiveNote />
        ) : note ? (
          <div className="note-body" key={note.id}>
            <ReadGrips pad={96} />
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
            <FollowUp key={note.id} title={note.title} summary={note.summary} blocks={note.blocks} />
          </div>
        ) : (
          <div className="note-none">
            <span className="tile">
              <Mic size={20} strokeWidth={1.75} />
            </span>
            <b>Flip the switch when a meeting starts</b>
            <p>Tentey hears your microphone and your computer’s sound, and writes the notes when you switch it off. When Zoom, Teams or Meet starts a call, it switches on by itself.</p>
          </div>
        )}
      </article>
    </div>
  );
}

/** The note while it records: name it, watch both sources being heard, type your own notes. */
function LiveNote() {
  const nt = useNotetaker();
  const now = useTicker(nt.phase === 'recording');
  const mic = useRef<HTMLElement>(null);
  const computer = useRef<HTMLElement>(null);
  // The meters move with the sound, written straight to the bars so nothing else redraws.
  useEffect(() => {
    if (nt.phase !== 'recording') return;
    let frame = 0;
    const tick = () => {
      const l = levels();
      mic.current?.style.setProperty('--level', String(l.mic));
      computer.current?.style.setProperty('--level', String(l.computer));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [nt.phase]);
  const writing = nt.phase === 'finishing';
  return (
    <div className="note-body live">
      <ReadGrips pad={96} />
      <p className="note-when live-when">
        <span className={`live-dot ${nt.phase}`} />
        {nt.phase === 'recording' ? `Recording · ${clock(now - nt.startedAt)}` : writing ? 'Writing your notes…' : 'Starting…'}
      </p>
      <input className="live-title" placeholder="Untitled meeting" value={nt.title} maxLength={120} disabled={writing} onChange={(e) => setLive({ title: e.target.value })} />
      <div className="live-sources">
        <span className={`live-source ${nt.sources.mic ? '' : 'off'}`} ref={mic}>
          <Mic size={14} />
          Your microphone
          <i />
        </span>
        <span className={`live-source ${nt.sources.computer ? '' : 'off'}`} ref={computer}>
          <MonitorSpeaker size={14} />
          {nt.sources.computer || nt.phase !== 'recording' ? 'Computer sound' : 'Computer sound unavailable'}
          <i />
        </span>
      </div>
      <textarea
        className="live-typed"
        placeholder="Type your own notes here if you like. Tentey adds its write-up below them when you switch off."
        value={nt.typed}
        disabled={writing}
        onChange={(e) => setLive({ typed: e.target.value })}
      />
    </div>
  );
}
