import { ArrowUp, FileText, ShieldCheck, SquarePen } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

import { Button } from '@/components/Button';
import { ReadGrips } from '@/components/PaneGrip';
import { TentIcon } from '@/components/TentMark';
import { refreshConnections, type Connections } from '@/lib/connections';
import { loadPrefs, usePrefs } from '@/lib/prefs';
import { supabase } from '@/lib/supabase';

import './ask.css';

/* ---------- Notes, as the phone saves them ---------- */

export type NoteBlock = { id: string; type: 'h' | 'p' | 'li' | 'todo'; text: string; done?: boolean; due?: string };
export type NoteData = {
  id: string;
  title: string;
  summary?: string;
  startedAt: number;
  endedAt?: number;
  seconds?: number;
  source?: string;
  status?: string;
  folder?: string;
  eventTitle?: string;
  blocks?: NoteBlock[];
  people?: string[];
  remember?: string[];
};

/** Your notes, newest first, the same ones as on your iPhone. Null if they couldn't be loaded. */
export async function fetchNotes(): Promise<NoteData[] | null> {
  const { data, error } = await supabase.from('notes').select('id, data').eq('deleted', false).order('started_at', { ascending: false }).limit(200);
  if (error) return null;
  return (data ?? []).map((r) => r.data as NoteData).filter((n) => n && typeof n === 'object' && typeof n.id === 'string' && n.status !== 'listening');
}

/** Text without its **bold** marks. */
export const plain = (s: string) => s.replace(/\*\*/g, '');

/** **bold** marks drawn as bold. An unclosed `**` is shown as written. */
export function Rich({ text }: { text: string }) {
  const parts = text.split('**');
  if (parts.length % 2 === 0) return <>{text}</>;
  return <>{parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <span key={i}>{p}</span>))}</>;
}

/* ---------- Building the question, the way the phone's features/ask/ask.ts does ---------- */

const STOP = new Set(
  'a an and are at be but by did do for from had has have i in is it me my of on or so that the this to was we what when where who why will with you your about did does how'.split(' '),
);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

const noteLines = (n: NoteData) => (n.blocks ?? []).filter((b) => (b.type === 'li' || b.type === 'p') && b.text.trim()).map((b) => plain(b.text.trim()));
const haystack = (n: NoteData) => plain([n.title, n.summary ?? '', n.eventTitle ?? '', ...(n.people ?? []), ...(n.blocks ?? []).map((b) => b.text)].join(' ')).toLowerCase();
const isReady = (n: NoteData) => n.status === 'ready' && Boolean(n.blocks?.length || n.summary);
const sameDay = (a: number, b: Date) => new Date(a).toDateString() === b.toDateString();

const brief = (n: NoteData) => ({
  id: n.id.slice(0, 120),
  title: (n.title || 'Untitled').slice(0, 300),
  summary: (n.summary ?? '').slice(0, 2_000),
  // The server takes lines up to 500 characters: a long paragraph is trimmed, not refused.
  bullets: noteLines(n)
    .slice(0, 30)
    .map((l) => (l.length > 480 ? `${l.slice(0, 479)}…` : l)),
  startedAt: new Date(n.startedAt).toISOString(),
});

/** The notes most likely to answer `q`: shared words weigh most, recent notes break ties. */
function relevantNotes(q: string, notes: NoteData[], limit = 14): NoteData[] {
  const qs = new Set(words(q));
  const now = Date.now();
  return notes
    .filter(isReady)
    .map((n) => {
      let hit = 0;
      for (const w of words(haystack(n))) if (qs.has(w)) hit += 1;
      const days = (now - n.startedAt) / 86_400_000;
      return { n, score: hit * 3 + Math.max(0, 3 - days * 0.25) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.n);
}

/** What each note asked Tentey to remember, newest first, once each: the desktop's memories. */
function memoriesFrom(notes: NoteData[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of notes) {
    for (const r of n.remember ?? []) {
      const t = plain(r).replace(/\s+/g, ' ').trim();
      const k = t.toLowerCase();
      if (!t || seen.has(k)) continue;
      seen.add(k);
      out.push(t.slice(0, 1_000));
      if (out.length >= 40) return out;
    }
  }
  return out;
}

type Turn = { role: 'user' | 'assistant'; text: string };

type AskEvent = { title: string; start: string; end: string; location?: string; allDay?: boolean };

/**
 * What Tentey should know about this computer's connections, as plain facts: whether your calendar
 * and email are connected, and where to connect them. So when you ask about your calendar before
 * connecting it, the answer says how, instead of guessing.
 */
function connectionFacts(c: Connections): string[] {
  if (!c.loaded || !c.gcal.configured) return [];
  const where = 'the Connect your calendar and email card on Home, or Account under Calendar and email';
  return [
    c.gcal.email
      ? `Tentey's desktop app: Google Calendar is connected (${c.gcal.email}); the Calendar section below comes from it.`
      : `Tentey's desktop app: Google Calendar is not connected on this computer yet, so no calendar is available here. If they ask about their schedule, say so and that they can connect it from ${where}.`,
    c.gmail.email
      ? `Tentey's desktop app: Gmail is connected (${c.gmail.email}), send-only. Follow-up emails can be sent from a note with Email follow-up.`
      : `Tentey's desktop app: Gmail is not connected on this computer yet. To send follow-up emails they can connect it from ${where}. Tentey can never read their inbox.`,
  ];
}

/** Your calendar from two weeks ago to two weeks ahead, for questions about it. Empty if not connected. */
async function calendarForAsk(c: Connections): Promise<AskEvent[]> {
  if (!c.gcal.email) return [];
  const now = Date.now();
  const r = await Promise.race([window.tentey.gcal.events(now - 14 * 864e5, now + 14 * 864e5), new Promise<null>((res) => setTimeout(() => res(null), 6000))]);
  if (!r || !r.ok) return [];
  return r.value
    .filter((e) => !e.free)
    .slice(0, 300)
    .map((e) => ({
      title: e.title.slice(0, 300),
      start: new Date(e.start).toISOString(),
      end: new Date(e.end).toISOString(),
      ...(e.location ? { location: e.location.slice(0, 300) } : {}),
      ...(e.allDay ? { allDay: true } : {}),
    }));
}

export function askBody(question: string, history: Turn[], notes: NoteData[], events: AskEvent[] = [], facts: string[] = []) {
  // Today's notes always go along: "what did I miss" questions are about now.
  const today = notes.filter((n) => isReady(n) && sameDay(n.startedAt, new Date()));
  const picked = [...new Map([...today, ...relevantNotes(question, notes)].map((n) => [n.id, n])).values()].slice(0, 20);
  return {
    question,
    now: new Date().toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    history,
    context: { notes: picked.map(brief).slice(0, 32), events, memories: [...facts, ...memoriesFrom(notes)].slice(0, 500) },
  };
}

export function explain(res: { status: number; code?: string }): string {
  if (res.status === 429 && res.code === 'daily') return 'You’ve reached today’s limit for this. It resets tomorrow.';
  if (res.status === 402) return res.code === 'limit' ? 'You’ve used this month’s free questions.' : 'Ask needs a Tentey subscription.';
  if (res.status === 0) return 'Couldn’t reach Tentey. Check your connection.';
  return 'Tentey couldn’t answer that just now. Try again in a moment.';
}

/* ---------- Home can start a question here ---------- */

let queued: string | null = null;
const queueListeners = new Set<() => void>();

/** Asks `question` in the Ask pane (Home's shortcuts). Switch to Ask after calling it. */
export function askTentey(question: string) {
  queued = question;
  queueListeners.forEach((l) => l());
}

/* ---------- The thread ---------- */

type Message = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  pending?: boolean;
  failed?: boolean;
  cites?: { id: string; title: string }[];
};

/** Short starters above the typing bar while the chat is empty: the label, and what gets asked. */
const SUGGESTIONS: [string, string][] = [
  ['What did I miss?', 'What did I miss today?'],
  ['My action items', 'What do I owe people?'],
  ['Recap my week', 'Recap my week'],
];

const uid = () => `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const storeKey = (userId: string) => `tentey.ask.${userId}`;

function loadThread(userId: string): Message[] {
  try {
    const list = JSON.parse(localStorage.getItem(storeKey(userId)) ?? '[]') as Message[];
    return Array.isArray(list) ? list.filter((m) => m && !m.pending && typeof m.text === 'string') : [];
  } catch {
    return [];
  }
}

/** Tentey's reply: short lines, dash lines drawn as bullets, **bold** words bold. */
function ReplyText({ text }: { text: string }) {
  const lines = text.split('\n').filter((l, i, all) => l.trim() || (i > 0 && all[i - 1]!.trim()));
  return (
    <div className="ask-reply-text">
      {lines.map((l, i) => {
        if (!l.trim()) return <span key={i} className="ask-gap" />;
        if (/^\s*[-•*]\s+/.test(l)) {
          return (
            <p key={i} className="ask-li">
              <Rich text={l.replace(/^\s*[-•*]\s+/, '')} />
            </p>
          );
        }
        return (
          <p key={i}>
            <Rich text={l} />
          </p>
        );
      })}
    </div>
  );
}

function Typing() {
  return (
    <span className="ask-typing" role="status" aria-label="Tentey is writing">
      <i />
      <i />
      <i />
    </span>
  );
}

type Props = {
  userId: string;
  /** Whether the Ask pane is the one on screen. */
  active: boolean;
  onGo: (view: 'account') => void;
  onOpenNote?: (id: string) => void;
};

/**
 * Ask: a text thread with Tentey about your meetings and notes, like the phone's. Your texts are
 * black bubbles on the right; Tentey answers on the page, with the notes it used underneath.
 */
export function Ask({ userId, active, onGo, onOpenNote }: Props) {
  const [messages, setMessages] = useState<Message[]>(() => loadThread(userId));
  const [text, setText] = useState('');
  const [needConsent, setNeedConsent] = useState(false);
  const waiting = messages.some((m) => m.pending);
  const consent = usePrefs(userId).aiConsent === true;
  const thread = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const gen = useRef(0);
  const latest = useRef(messages);
  latest.current = messages;

  // Someone else signed in: their own thread.
  useEffect(() => {
    gen.current += 1;
    setMessages(loadThread(userId));
  }, [userId]);
  useEffect(() => {
    try {
      localStorage.setItem(storeKey(userId), JSON.stringify(messages.filter((m) => !m.pending).slice(-100)));
    } catch {
      /* Full storage only costs the saved thread. */
    }
  }, [messages, userId]);
  useEffect(() => {
    if (consent) setNeedConsent(false);
  }, [consent]);

  const update = useCallback((id: string, patch: Partial<Message>) => setMessages((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m))), []);

  const send = useCallback(
    async (raw: string) => {
      const typed = raw.trim();
      if (!typed || latest.current.some((m) => m.pending)) return;
      if (loadPrefs(userId).aiConsent !== true) {
        setNeedConsent(true);
        return;
      }
      setText('');
      const question = typed.slice(0, 3_800);
      const history: Turn[] = latest.current
        .filter((m) => !m.pending && !m.failed && m.text.trim())
        .slice(-12)
        .map((m) => ({ role: m.role, text: m.text.slice(0, 7_000) }));
      const replyId = uid();
      const at = Date.now();
      stick.current = true;
      setMessages((list) => [...list, { id: uid(), role: 'user', text: typed, at }, { id: replyId, role: 'assistant', text: '', at, pending: true }]);
      const mine = gen.current;
      try {
        const conn = await refreshConnections();
        const [notes, token, events] = await Promise.all([fetchNotes(), supabase.auth.getSession().then((r) => r.data.session?.access_token ?? ''), calendarForAsk(conn).catch(() => [])]);
        const all = notes ?? [];
        const res = await window.tentey.ai.ask(askBody(question, history, all, events, connectionFacts(conn)), token, (soFar) => {
          if (gen.current === mine) update(replyId, { text: soFar });
        });
        if (gen.current !== mine) return;
        if (res.ok) {
          const byId = new Map(all.map((n) => [n.id, n]));
          const cites = [...new Set(res.value.cites)].flatMap((id) => {
            const n = byId.get(id);
            return n ? [{ id, title: n.title || 'Untitled' }] : [];
          });
          update(replyId, { text: res.value.answer.trim() || 'I don’t have an answer for that.', cites, pending: false });
        } else {
          update(replyId, { text: explain(res), pending: false, failed: true });
        }
      } catch {
        if (gen.current === mine) update(replyId, { text: 'Tentey couldn’t answer that just now. Try again in a moment.', pending: false, failed: true });
      }
    },
    [userId, update],
  );

  // A question started from Home.
  useEffect(() => {
    const take = () => {
      if (queued === null) return;
      const q = queued;
      queued = null;
      void send(q);
    };
    take();
    queueListeners.add(take);
    return () => void queueListeners.delete(take);
  }, [send]);

  // Ready to type the moment the pane shows.
  useEffect(() => {
    if (active) input.current?.focus();
  }, [active]);

  // Follow the conversation while you're at the bottom; leave it alone if you scrolled up to read.
  useLayoutEffect(() => {
    const el = thread.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, needConsent]);
  const onScroll = () => {
    const el = thread.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  // The field grows with what you write, up to a few lines.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [text]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(text);
    }
  };

  const newChat = () => {
    gen.current += 1;
    setMessages([]);
    setNeedConsent(false);
    input.current?.focus();
  };

  const showConsent = !consent && (needConsent || !messages.length);

  return (
    <div className="ask">
      <header className="ask-head">
        <div className="ask-title">
          <h1>Ask</h1>
          <span>Anything about your meetings and notes.</span>
        </div>
        <Button kind="quiet" onClick={newChat} disabled={!messages.length}>
          <SquarePen size={15} /> New chat
        </Button>
      </header>

      <div className="ask-thread" ref={thread} onScroll={onScroll}>
        <div className="ask-col">
          <ReadGrips pad={48} />
          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const gap = prev && prev.role !== m.role ? 'turn' : '';
            if (m.role === 'user') {
              return (
                <div key={m.id} className={`ask-msg mine ${gap}`}>
                  <div className="ask-bubble">{m.text}</div>
                </div>
              );
            }
            return (
              <div key={m.id} className={`ask-msg theirs ${gap} ${m.failed ? 'failed' : ''}`}>
                <span className="ask-avatar">
                  <TentIcon size={15} color="#fff" />
                </span>
                <div className="ask-reply">
                  {m.pending && !m.text ? <Typing /> : <ReplyText text={m.text} />}
                  {m.cites?.length ? (
                    <div className="ask-cites">
                      {m.cites.map((c) => (
                        <button key={c.id} className="ask-cite" onClick={() => onOpenNote?.(c.id)} title={`Open ${c.title}`}>
                          <FileText size={12} strokeWidth={1.8} />
                          <span>From: {c.title}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="ask-dock">
        <div className="ask-col">
          {showConsent ? (
            <div className="ask-consent" role="note">
              <span className="tile">
                <ShieldCheck size={17} strokeWidth={1.8} />
              </span>
              <div>
                <b>Turn on Tentey’s AI to ask</b>
                <p>Ask reads your notes to answer. Turn on Tentey’s AI in Account, under Privacy, and come back.</p>
              </div>
              <Button kind="secondary" onClick={() => onGo('account')}>
                Open Account
              </Button>
            </div>
          ) : !messages.length ? (
            <div className="ask-suggest">
              {SUGGESTIONS.map(([label, q]) => (
                <button key={label} className="ask-chip" onClick={() => void send(q)}>
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="ask-field" onClick={() => input.current?.focus()}>
            <textarea
              ref={input}
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              placeholder="Text Tentey"
              aria-label="Text Tentey"
              maxLength={3_800}
            />
            <button className="ask-send" onClick={() => void send(text)} disabled={!text.trim() || waiting} aria-label="Send">
              <ArrowUp size={17} strokeWidth={2.2} />
            </button>
          </div>
          <p className="ask-hint">Enter to send, Shift+Enter for a new line</p>
        </div>
      </div>
    </div>
  );
}
