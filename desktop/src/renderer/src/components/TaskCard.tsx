import { useState } from 'react';

import { addReaction, displayName, personById, type TasksCard } from '../lib/chats';
import { acceptTasks } from '../lib/todos';
import './chatFiles.css';

const KEY = 'tentey.team-tasks';

/** Which task cards you accepted here (message id → note id), so the card remembers. */
function acceptedNote(messageId: string): string | null {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>)[messageId] ?? null;
  } catch {
    return null;
  }
}
function remember(messageId: string, noteId: string) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>;
    all[messageId] = noteId;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Private mode or full storage: the card just forgets after a restart.
  }
}

const dueLine = (due?: string) => {
  if (!due) return '';
  const d = new Date(`${due}T12:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
};

function Box({ done }: { done: boolean }) {
  return (
    <svg className={`task-box ${done ? 'done' : ''}`} width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill={done ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" />
      {done && <path d="M4.6 8.3l2.2 2.2 4.6-4.9" fill="none" stroke="var(--paper, #fff)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

/**
 * Tasks an agent handed one person with their briefing. That person accepts them into their own
 * to-dos (and the team sees a check on the message); everyone else sees whose they are.
 */
export function TaskCard({ messageId, card, me, from, checked }: { messageId: string; card: TasksCard; me: string; from: string; checked: boolean }) {
  const [noteId, setNoteId] = useState(() => acceptedNote(messageId));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const mine = card.for === me;
  const items = (Array.isArray(card.items) ? card.items : []).filter((t) => t && typeof t.title === 'string' && t.title.trim()).slice(0, 10);
  if (!items.length) return null;

  async function accept() {
    if (busy || noteId) return;
    setBusy(true);
    setProblem('');
    try {
      const id = await acceptTasks(card.title, from, items);
      remember(messageId, id);
      setNoteId(id);
      if (!checked) await addReaction(messageId, '✅').catch(() => {});
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t add them.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="msg-tasks">
      <div className="msg-tasks-head">
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 4l1.4 1.4L6 2.8M2 9l1.4 1.4L6 7.8M8.5 4h5.5M8.5 9h5.5M2 13.5h12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>{mine ? 'Tasks for you' : `Tasks for ${displayName(personById(card.for)).replace('Someone', 'a teammate')}`}</span>
      </div>
      <ul>
        {items.map((t, i) => (
          <li key={`${i}-${t.title}`}>
            <Box done={Boolean(mine && noteId)} />
            <div>
              <span>{t.title}</span>
              {t.due && <small>Due {dueLine(t.due)}</small>}
            </div>
          </li>
        ))}
      </ul>
      {mine &&
        (noteId ? (
          <div className="msg-tasks-done">In your to-dos</div>
        ) : (
          <button className="msg-tasks-accept" disabled={busy} onClick={() => void accept()}>
            {busy ? 'Adding…' : items.length === 1 ? 'Accept task' : `Accept ${items.length} tasks`}
          </button>
        ))}
      {problem && <small className="msg-tasks-problem">{problem}</small>}
    </div>
  );
}
