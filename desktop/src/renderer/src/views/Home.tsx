import { ArrowUpRight, CircleCheck, CircleDashed, NotebookPen } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { ConnectCard } from '@/components/ConnectCard';
import { RecordSwitch } from '@/components/RecordSwitch';
import type { PaneId } from '@/lib/nav';
import { saveTodo, withTodo } from '@/lib/todos';
import { askTentey, fetchNotes, Rich, plain, type NoteData } from '@/views/Ask';

import './home.css';

/** The phone's Home shortcuts, minus the one that needs a calendar. */
const ASKS = ['What did I miss today?', 'What are my action items?', 'Recap my week'];

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const timeOf = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayOf = (ms: number) => {
  const d = new Date(ms);
  if (d.toDateString() === new Date().toDateString()) return 'Today';
  if (d.toDateString() === new Date(Date.now() - 864e5).toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
};
const minutes = (n: NoteData) => {
  const s = n.seconds ?? (n.endedAt && n.endedAt > n.startedAt ? (n.endedAt - n.startedAt) / 1000 : 0);
  return s >= 60 ? `${Math.round(s / 60)} min` : s > 0 ? '<1 min' : '';
};
/** "Due today", "Due Fri", "Overdue", like the phone's to-do rows. */
function dueLabel(due: string): string {
  const d = new Date(`${due.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const days = Math.round((d.getTime() - today.getTime()) / 864e5);
  if (days < 0) return 'Overdue';
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days < 7) return `Due ${d.toLocaleDateString(undefined, { weekday: 'short' })}`;
  return `Due ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

function NoteCard({ note, onOpen }: { note: NoteData; onOpen: () => void }) {
  const open = (note.blocks ?? []).filter((b) => b.type === 'todo' && b.text.trim() && !b.done).length;
  const first = (note.blocks ?? []).find((b) => (b.type === 'p' || b.type === 'li') && b.text.trim())?.text ?? '';
  const body = note.summary?.trim() || first;
  const meta = [`${dayOf(note.startedAt)}, ${timeOf(note.startedAt)}`, note.folder, note.source === 'written' ? 'Written' : minutes(note)].filter(Boolean).join(' · ');
  return (
    <button className="home-note" onClick={onOpen}>
      <span className="home-note-meta">{meta}</span>
      <b>{note.title || 'Untitled'}</b>
      {body ? (
        <span className="home-note-body">
          <Rich text={body} />
        </span>
      ) : null}
      <span className="home-note-foot">
        {open ? (
          <>
            <CircleCheck size={13} strokeWidth={1.8} /> {open} action item{open === 1 ? '' : 's'}
          </>
        ) : null}
      </span>
    </button>
  );
}

type Props = {
  userId: string;
  first: string;
  onGo: (p: PaneId) => void;
  /** Changes when a note is saved or Home is shown again, to fetch the notes afresh. */
  reloadKey: number;
  onOpenNote?: (id: string) => void;
};

/**
 * Home, like the phone's: the date and a greeting, the record switch, shortcuts into Ask, your latest
 * notes and the action items still open from the last two weeks.
 */
export function Home({ userId, first, onGo, reloadKey, onOpenNote }: Props) {
  const [notes, setNotes] = useState<NoteData[] | null>(null);
  const [problem, setProblem] = useState('');
  /** Next steps just ticked off: they show as done for a moment before leaving the list. */
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let live = true;
    void fetchNotes().then((list) => {
      if (!live) return;
      if (list === null) {
        setProblem('Couldn’t load your notes. Check your connection.');
        setNotes((n) => n ?? []);
      } else {
        setProblem('');
        setNotes(list);
      }
    });
    return () => {
      live = false;
    };
  }, [reloadKey, userId]);

  const recent = useMemo(() => (notes ?? []).filter((n) => n.status !== 'failed').slice(0, 3), [notes]);
  const todos = useMemo(() => {
    const since = Date.now() - 14 * 864e5;
    return (notes ?? [])
      .filter((n) => n.startedAt > since)
      .flatMap((n) => (n.blocks ?? []).filter((b) => b.type === 'todo' && b.text.trim() && !b.done).map((t) => ({ note: n, t })))
      .sort((a, b) => (a.t.due ?? '9999').localeCompare(b.t.due ?? '9999') || b.note.startedAt - a.note.startedAt)
      .slice(0, 6);
  }, [notes]);

  const open = (id: string) => (onOpenNote ? onOpenNote(id) : onGo('notes'));
  const tick = async (noteId: string, blockId: string) => {
    const key = `${noteId}-${blockId}`;
    setTicked((s) => new Set(s).add(key));
    const [ok] = await Promise.all([saveTodo(noteId, blockId, true), new Promise((r) => setTimeout(r, 700))]);
    setTicked((s) => {
      const n = new Set(s);
      n.delete(key);
      return n;
    });
    if (ok) setNotes((list) => list?.map((n) => (n.id === noteId ? withTodo(n, blockId, true) : n)) ?? list);
    else setProblem('Couldn’t save that. Check your connection and try again.');
  };
  const ask = (q: string) => {
    askTentey(q);
    onGo('ask');
  };

  return (
    <div className="pane-inner home">
      <header className="home-hello">
        <span className="home-date">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
        <h1>{first ? `${greeting()}, ${first}` : greeting()}</h1>
      </header>

      <ConnectCard />

      <RecordSwitch onStarted={() => onGo('notes')} />

      <div className="home-asks">
        {ASKS.map((q) => (
          <button key={q} className="home-ask" onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>

      <section className="home-sec">
        <div className="home-label">
          <h2>Recent notes</h2>
          <button className="home-more" onClick={() => onGo('notes')}>
            All notes <ArrowUpRight size={13} />
          </button>
        </div>
        {problem ? <p className="home-problem">{problem}</p> : null}
        {notes === null ? (
          <div className="home-notes">
            {[0, 1, 2].map((i) => (
              <span key={i} className="home-note skeleton" />
            ))}
          </div>
        ) : recent.length ? (
          <div className="home-notes">
            {recent.map((n) => (
              <NoteCard key={n.id} note={n} onOpen={() => open(n.id)} />
            ))}
          </div>
        ) : (
          <div className="home-empty">
            <span className="tile">
              <NotebookPen size={18} strokeWidth={1.8} />
            </span>
            <div>
              <b>Your notes will appear here</b>
              <p>Join a call on Zoom, Teams or Meet and Tentey writes it up when it ends. Or turn on the switch above. Notes from your iPhone show up here too.</p>
            </div>
          </div>
        )}
      </section>

      <section className="home-sec">
        <div className="home-label">
          <h2>Action items</h2>
          {todos.length ? <span className="home-count">{todos.length === 6 ? 'Latest 6' : todos.length}</span> : null}
        </div>
        {notes === null ? (
          <div className="home-todos">
            {[0, 1, 2].map((i) => (
              <span key={i} className="home-todo skeleton" />
            ))}
          </div>
        ) : todos.length ? (
          <div className="home-todos">
            {todos.map(({ note, t }) => (
              <div key={`${note.id}-${t.id}`} className={`home-todo ${ticked.has(`${note.id}-${t.id}`) ? 'done' : ''}`}>
                <button
                  type="button"
                  className="home-todo-check"
                  role="checkbox"
                  aria-checked={ticked.has(`${note.id}-${t.id}`)}
                  aria-label={`Mark done: ${plain(t.text)}`}
                  title="Mark as done"
                  disabled={ticked.has(`${note.id}-${t.id}`)}
                  onClick={() => void tick(note.id, t.id)}
                >
                  {ticked.has(`${note.id}-${t.id}`) ? <CircleCheck size={17} strokeWidth={1.9} /> : <CircleDashed size={17} strokeWidth={1.8} />}
                </button>
                <button type="button" className="home-todo-text" onClick={() => open(note.id)}>
                  <span className="home-todo-line">
                    <Rich text={t.text} />
                  </span>
                  <span className="home-todo-meta">{[t.due ? dueLabel(t.due) : '', plain(note.title || 'Untitled')].filter(Boolean).join(' · ')}</span>
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="home-empty">
            <span className="tile">
              <CircleCheck size={18} strokeWidth={1.8} />
            </span>
            <div>
              <b>{notes.length ? 'Nothing open' : 'No action items yet'}</b>
              <p>
                {notes.length
                  ? 'No open to-dos from your meetings in the last two weeks. New ones show up here as Tentey writes them down.'
                  : 'When someone says “I’ll send that over”, Tentey writes it down as a to-do and it shows up here.'}
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
