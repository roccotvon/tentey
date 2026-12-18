import { CircleCheck, CircleDashed, Mic, MonitorSpeaker, PenLine, Pencil, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/Button';
import { FollowUp } from '@/components/FollowUp';
import { ShareToTeam } from '@/components/ShareToTeam';
import { notePdf } from '@/lib/chatFiles';
import { pageFromNote } from '@/lib/live/model';
import type { Snapshot } from '@/lib/teams';
import { PaneGrip, ReadGrips } from '@/components/PaneGrip';
import { RecordSwitch } from '@/components/RecordSwitch';
import { typing, useCommands } from '@/lib/commands';
import { clearNotice, clock, dropPending, levels, retryPending, setLive, useNotetaker, useTicker } from '@/lib/notetaker';
import { supabase } from '@/lib/supabase';
import { saveTodo, withTodo } from '@/lib/todos';

type Block = { id: string; type: 'h' | 'p' | 'li' | 'todo'; text: string; done?: boolean };
type Note = { id: string; title: string; summary?: string; startedAt: number; endedAt?: number; blocks?: Block[]; source?: string; status?: string; [k: string]: unknown };

const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** What you type, as the phone's blocks: "# " a heading, "- " a bullet, "[] " a to-do, anything else a line. */
function toBlocks(text: string): Block[] {
  const out: Block[] = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const l = raw.trim();
    if (!l) continue;
    let m: RegExpExecArray | null;
    if ((m = /^#{1,3}\s+(.*)$/.exec(l))) out.push({ id: uid('b'), type: 'h', text: m[1]! });
    else if ((m = /^(?:[-*+]\s+)?\[([ xX]?)\]\s+(.*)$/.exec(l))) out.push({ id: uid('b'), type: 'todo', text: m[2]!, ...(m[1]?.trim() ? { done: true } : {}) });
    else if ((m = /^(?:[-*+•]|\d+[.)])\s+(.*)$/.exec(l))) out.push({ id: uid('b'), type: 'li', text: m[1]! });
    else out.push({ id: uid('b'), type: 'p', text: l });
  }
  return out;
}
/** And back, for editing a note you wrote. */
const toText = (blocks: Block[] = []) =>
  blocks.map((b) => (b.type === 'h' ? `# ${b.text}` : b.type === 'li' ? `- ${b.text}` : b.type === 'todo' ? `[${b.done ? 'x' : ' '}] ${b.text}` : b.text)).join('\n');

type Draft = { id: string | null; title: string; body: string };

const when = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(Date.now() - 864e5);
  const day = d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === yesterday.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
};
const length = (n: Note) => (n.endedAt && n.endedAt > n.startedAt ? `${Math.max(1, Math.round((n.endedAt - n.startedAt) / 60000))} min` : '');

/** **bold** marks drawn as bold. */
/** A note as a card in a team chat: the same shape the phone shares. */
function snapshotOf(n: Note): Snapshot {
  return {
    id: n.id,
    title: n.title || 'Untitled',
    summary: n.summary,
    kind: typeof n.kind === 'string' ? n.kind : 'meeting',
    startedAt: n.startedAt,
    endedAt: n.endedAt,
    people: Array.isArray(n.people) ? (n.people as string[]) : [],
    blocks: (n.blocks ?? []).map((b) => ({ type: b.type, text: b.text, ...(b.done ? { done: true } : {}) })),
  };
}

function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*/);
  return <>{parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <span key={i}>{p}</span>))}</>;
}

/** The recorder's state, a list of your notes (the same ones as on your iPhone), and the one you picked. */
export function Notes({ reloadKey, asked, active }: { reloadKey: number; asked?: { id: string; at: number } | null; active: boolean }) {
  const nt = useNotetaker();
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [sharing, setSharing] = useState(false);

  /** Saves the note you wrote, in the phone's shape, so it's on your iPhone too. */
  const saveDraft = async () => {
    if (!draft || saving) return;
    const blocks = toBlocks(draft.body);
    const title = draft.title.trim() || blocks.find((b) => b.type === 'h')?.text.replace(/\*\*/g, '') || 'Untitled';
    if (!blocks.length && !draft.title.trim()) return setDraft(null);
    setSaving(true);
    setSaveErr('');
    const now = Date.now();
    const old = draft.id ? notes?.find((n) => n.id === draft.id) : undefined;
    const first = blocks.find((b) => b.type !== 'h')?.text.replace(/\*\*/g, '') ?? '';
    const note: Note = {
      people: [],
      remember: [],
      ...(old ?? {}),
      id: old?.id ?? uid('note'),
      status: 'ready',
      source: old?.source ?? 'written',
      kind: (old?.kind as string | undefined) ?? 'thought',
      startedAt: old?.startedAt ?? now,
      endedAt: old?.endedAt ?? now,
      updatedAt: now,
      seconds: (old?.seconds as number | undefined) ?? 0,
      title: title.slice(0, 200),
      summary: old && old.source !== 'written' ? (old.summary ?? '') : first.length > 140 ? `${first.slice(0, 139)}…` : first,
      blocks,
      ...(old ? { edited: true } : {}),
    };
    const { error } = await supabase.from('notes').upsert({
      id: note.id,
      data: note,
      title: note.title,
      folder: (note.folder as string | undefined) ?? null,
      started_at: new Date(note.startedAt).toISOString(),
      updated_at: new Date(now).toISOString(),
      deleted: false,
    });
    setSaving(false);
    if (error) return setSaveErr('Couldn’t save it. Check your connection and try again.');
    setNotes((list) => [note, ...(list ?? []).filter((n) => n.id !== note.id)].sort((a, b) => b.startedAt - a.startedAt));
    setPicked(note.id);
    setDraft(null);
  };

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
  // Notes from your iPhone arrive in the background: pick them up whenever Tentey comes to the
  // front, and every minute while it's open.
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && void load();
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    const timer = setInterval(again, 60_000);
    return () => {
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
      clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    if (nt.ready) setPicked(nt.ready.id);
  }, [nt.ready]);
  useEffect(() => {
    if (asked) {
      setDraft(null);
      setPicked(asked.id);
    }
  }, [asked]);

  const note = notes?.find((n) => n.id === picked) ?? null;

  // The command bar and Ctrl/⌘+N: write a note yourself.
  useCommands((c) => {
    if (c === 'new-note') setDraft({ id: null, title: '', body: '' });
  });
  // J / K or Down / Up walk the list when you're not typing.
  const walk = useRef<(step: number) => void>(() => {});
  walk.current = (step) => {
    if (!notes?.length || draft) return;
    const i = notes.findIndex((n) => n.id === picked);
    const next = notes[i < 0 ? 0 : Math.min(notes.length - 1, Math.max(0, i + step))];
    if (next) setPicked(next.id);
  };
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      const step = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      walk.current(step);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  /** Ticks a next step off at once, then saves it; puts it back if it couldn't be saved. */
  const tick = async (noteId: string, blockId: string, done: boolean) => {
    const apply = (d: boolean) => setNotes((list) => list?.map((n) => (n.id === noteId ? withTodo(n, blockId, d) : n)) ?? list);
    apply(done);
    if (await saveTodo(noteId, blockId, done)) return setProblem('');
    apply(!done);
    setProblem('Couldn’t save that. Check your connection and try again.');
  };

  return (
    <div className="notes">
      <PaneGrip name="notes-list" def={340} min={260} max={560} label="Resize the notes list" />
      <div className="notes-list">
        <div className="notes-head">
          <h1>Notes</h1>
          <button type="button" className="followup-btn slim notes-new" onClick={() => setDraft({ id: null, title: '', body: '' })} title="Write a note yourself">
            <PenLine size={14} strokeWidth={2} /> New note
          </button>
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
          {nt.pending.map((p) => (
            <div key={p.id} className="note-pending" role="group" aria-label="Meeting not written up yet">
              <b>{p.title || (p.app && p.app !== 'Tentey' ? `${p.app} meeting` : 'Meeting')}</b>
              <span className="note-meta">
                {when(p.startedAt)}
                {p.endedAt > p.startedAt && ` · ${Math.max(1, Math.round((p.endedAt - p.startedAt) / 60000))} min`}
              </span>
              <span className="note-pending-why">{p.busy ? 'Writing your notes…' : `${p.error || 'Notes not written yet.'} The meeting is kept here.`}</span>
              <div className="note-pending-actions">
                <Button
                  kind="quiet"
                  disabled={p.busy}
                  onClick={() => {
                    if (window.confirm('Discard this meeting? Its transcript is deleted and the notes can’t be written later.')) dropPending(p.id);
                  }}
                >
                  Discard
                </Button>
                <Button kind="primary" busy={p.busy} onClick={() => void retryPending(p.id)}>
                  Try again
                </Button>
              </div>
            </div>
          ))}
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
        ) : draft ? (
          <div className="note-body note-write" key={draft.id ?? 'new'}>
            <ReadGrips pad={96} />
            <p className="note-when">{draft.id ? 'Editing' : 'New note'} · saved to your account, so it’s on your iPhone too</p>
            <input
              className="live-title"
              placeholder="Title"
              value={draft.title}
              maxLength={200}
              autoFocus={!draft.id}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  (e.currentTarget.parentElement?.querySelector('textarea') as HTMLTextAreaElement | null)?.focus();
                }
              }}
            />
            <textarea
              className="live-typed note-write-body"
              placeholder={'Write anything. Start a line with # for a heading, - for a bullet, or [] for a to-do.'}
              value={draft.body}
              autoFocus={!!draft.id}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) {
                  e.preventDefault();
                  void saveDraft();
                }
                if (e.key === 'Escape') setDraft(null);
              }}
            />
            {saveErr && <p className="conn-err">{saveErr}</p>}
            <div className="followup-actions note-write-actions">
              <span>Ctrl+S saves</span>
              <Button kind="quiet" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button kind="primary" busy={saving} disabled={!draft.title.trim() && !draft.body.trim()} onClick={() => void saveDraft()}>
                Save note
              </Button>
            </div>
          </div>
        ) : note ? (
          <div className="note-body" key={note.id}>
            <ReadGrips pad={96} />
            <p className="note-when">
              {when(note.startedAt)}
              {length(note) && ` · ${length(note)}`}
            </p>
            <div className="note-title-row">
              <h2>{note.title || 'Untitled'}</h2>
              <button type="button" className="icon-btn" aria-label="Edit this note" title="Edit this note" onClick={() => setDraft({ id: note.id, title: note.title, body: toText(note.blocks) })}>
                <Pencil size={15} strokeWidth={1.8} />
              </button>
            </div>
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
                <button
                  key={b.id}
                  type="button"
                  role="checkbox"
                  aria-checked={!!b.done}
                  title={b.done ? 'Mark as not done' : 'Mark as done'}
                  className={`bl todo ${b.done ? 'done' : ''}`}
                  onClick={() => void tick(note.id, b.id, !b.done)}
                >
                  {b.done ? <CircleCheck size={16} /> : <CircleDashed size={16} />}
                  <span>
                    <Rich text={b.text} />
                  </span>
                </button>
              ) : (
                <p key={b.id} className="bl">
                  <Rich text={b.text} />
                </p>
              ),
            )}
            <div className="note-acts">
              <button type="button" className="followup-btn" onClick={() => setSharing(true)}>
                <Users size={14} strokeWidth={2} /> Share to team
              </button>
              <FollowUp key={note.id} title={note.title} summary={note.summary} blocks={note.blocks} snapshot={snapshotOf(note)} />
            </div>
            {sharing && (
              <ShareToTeam
                what={note.title || 'Untitled'}
                note={snapshotOf(note)}
                live={{ content: pageFromNote(`note-${note.id}`, note), localId: `note-${note.id}` }}
                pdf={() => notePdf(snapshotOf(note))}
                onClose={() => setSharing(false)}
              />
            )}
          </div>
        ) : (
          <div className="note-none">
            <span className="tile">
              <Mic size={20} strokeWidth={1.75} />
            </span>
            <b>Flip the switch when a meeting starts</b>
            <p>Tentey hears your microphone and your computer’s sound, and writes the notes when you switch it off. When Zoom, Teams or Meet starts a call, it switches on by itself.</p>
            <button type="button" className="followup-btn slim" onClick={() => setDraft({ id: null, title: '', body: '' })}>
              <PenLine size={14} strokeWidth={2} /> Or write a note yourself
            </button>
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
