import { ArrowUp, Bell, BellOff, CalendarDays, Check, CircleCheck, CornerDownRight, FileText, Hash, Link2, ListChecks, Loader2, PenSquare, Plus, Search, Sparkles, Trash2, UsersRound, X } from 'lucide-react';
import { Fragment, type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AttachButton, FileTray, MessageFiles, NotePdfTool, useChatFiles } from '@/components/ChatFiles';
import { PaneGrip } from '@/components/PaneGrip';
import { PersonMark } from '@/components/PersonMark';
import { TeamAgents } from '@/components/TeamAgents';
import { TeamMembers } from '@/components/TeamMembers';
import { TeamTile } from '@/components/TeamTile';
import { TentIcon, TentTile } from '@/components/TentMark';
import {
  addReaction,
  AGENTS,
  agentName,
  callAgent,
  calledAgent,
  clockTime,
  displayName,
  type Dm,
  findPeople,
  hidden,
  loadDms,
  loadMessages,
  loadReactions,
  nameAgents,
  type Message,
  type Person,
  personById,
  preview,
  type Reaction,
  removeMessage,
  removeReaction,
  send,
  startDm,
  watchChat,
  watchList,
  when,
} from '@/lib/chats';
import { chatKey, countOf, type Count, expectAnswer, isForMe, type Level, levelFor, levelOf, seeChat, seenAt, setLevel, setLooking, teamCount, useInbox } from '@/lib/inbox';
import { send as sendCommand } from '@/lib/commands';
import type { PaneId } from '@/lib/nav';
import { DayPicker } from '@/components/DayPicker';
import { DONE, dueLabel, inDays, isTask, nextWeekday, postTask, type TaskCard, tasksFromList, today } from '@/lib/tasks';
import { loadPrefs } from '@/lib/prefs';
import {
  type Agent,
  type Channel,
  channelNameProblem,
  cleanChannelName,
  createChannel,
  GALLERY,
  lastChannel,
  loadAgents,
  rememberChannel,
  type Snapshot,
  type Team,
  teamInviteLink,
  useChannels,
  useTeams,
  whoIsIn,
} from '@/lib/teams';
import { TaskCard as TaskListCard } from '@/components/TaskCard';
import { Rich } from '@/views/Ask';

import './chats.css';

type Props = {
  userId: string;
  me: string;
  active: boolean;
  onGo: (p: PaneId) => void;
  /** The team picked in the sidebar, whose General chat shows here. */
  team: string | null;
  onTeam: (id: string | null) => void;
  onNewTeam: () => void;
};

const initials = (s: string) =>
  s
    .replace(/^@/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** A person's picture, or their initials when they have none. */
function Monogram({ text, photo, size = 40 }: { text: string; photo?: string | null; size?: number }) {
  return <PersonMark className="mono" photo={photo} fallback={initials(text)} style={{ width: size, height: size, fontSize: size * 0.36 }} />;
}

/** A chat's unread, at the row's end: a number for things for you, a dot for the rest. Muted chats only go bold. */
function Unread({ count, muted = false }: { count: Count; muted?: boolean }) {
  if (count.personal) return <span className="chat-count" aria-label={`${count.personal} for you`}>{count.personal > 99 ? '99+' : count.personal}</span>;
  if (count.unread && !muted) return <span className="chat-dot" aria-label="Unread" />;
  return null;
}

/** Whether the window is in front, so a chat only counts as read while you can actually see it. */
function useWindowFront(): boolean {
  const [front, setFront] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFront(document.hasFocus() && document.visibilityState === 'visible');
    window.addEventListener('focus', on);
    window.addEventListener('blur', on);
    document.addEventListener('visibilitychange', on);
    return () => {
      window.removeEventListener('focus', on);
      window.removeEventListener('blur', on);
      document.removeEventListener('visibilitychange', on);
    };
  }, []);
  return front;
}

let ruler: CanvasRenderingContext2D | null = null;
/** How wide a line of text is in a given CSS font, in pixels. */
function textWidth(text: string, font: string): number {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return text.length * 7.5;
  ruler.font = font;
  return ruler.measureText(text).width;
}

/** Chats: Tentey, your teams, then your direct messages, newest first; the one you picked on the right. */
export function Chats({ userId, me, active, onGo, team, onTeam, onNewTeam }: Props) {
  const { teams } = useTeams();
  const [dms, setDms] = useState<Dm[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  useInbox();

  // A load that fails tries once more on its own a few seconds later, then offers Try again.
  const refresh = useCallback(() => {
    const go = (again: boolean) =>
      loadDms(userId)
        .then((d) => {
          setDms(d);
          setFailed(false);
        })
        .catch(() => (again ? setTimeout(() => go(false), 3000) : setFailed(true)));
    setFailed(false);
    void go(true);
  }, [userId]);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);
  useEffect(() => watchList(userId, refresh), [userId, refresh]);

  const current = dms?.find((d) => d.id === open) ?? null;
  const openTeam = team ? (teams?.find((t) => t.id === team) ?? null) : null;

  function pick(id: string) {
    setComposing(false);
    setOpen(id);
    onTeam(null);
  }
  function pickTeam(id: string) {
    setComposing(false);
    onTeam(id);
  }
  // A notification or card was clicked: open that exact chat (and channel).
  const pickRef = useRef({ pick, pickTeam, refresh });
  pickRef.current = { pick, pickTeam, refresh };
  useEffect(() => {
    const on = (e: Event) => {
      const { teamId, channelId, dm } = (e as CustomEvent<{ teamId: string; channelId: string | null; dm: boolean }>).detail;
      if (dm) {
        pickRef.current.refresh();
        return pickRef.current.pick(teamId);
      }
      rememberChannel(teamId, channelId);
      window.dispatchEvent(new CustomEvent('tentey:open-channel', { detail: { teamId, channelId } }));
      pickRef.current.pickTeam(teamId);
    };
    window.addEventListener('tentey:open-chat', on);
    return () => window.removeEventListener('tentey:open-chat', on);
  }, []);

  return (
    <div className="chats">
      <PaneGrip name="chats-list" def={320} min={240} max={520} cap="var(--chats-cap, 45%)" label="Resize the conversations list" />
      <div className="chat-list">
        <div className="notes-head">
          <h1>Chats</h1>
          <button className="icon-pill" onClick={() => setComposing(true)} title="New message" aria-label="New message" disabled={!me}>
            <PenSquare size={16} />
          </button>
        </div>
        <p className="sub">Your teams and direct messages. Mention @tentey in any chat to bring it in.</p>
        <div className="chat-rows">
          <div className="chat-group">
            <span>Teams</span>
            <button className="link" onClick={onNewTeam}>
              <Plus size={13} strokeWidth={2.2} />
              New team
            </button>
          </div>
          {teams?.map((t) => {
            const c = teamCount(t.id);
            const muted = levelOf(t.id) === 'none';
            return (
              <button key={t.id} className={`chat-row ${openTeam?.id === t.id && !composing ? 'on' : ''} ${c.unread ? 'new' : ''} ${muted ? 'muted' : ''}`} onClick={() => pickTeam(t.id)}>
                <TeamTile team={t} />
                <span className="chat-row-text">
                  <span className="chat-row-top">
                    <b>{t.name}</b>
                    {muted && <BellOff size={12} className="chat-muted" aria-label="Muted" />}
                  </span>
                  <span className="chat-row-sub">{whoIsIn(t, userId)}</span>
                </span>
                <Unread count={c} muted={muted} />
              </button>
            );
          })}
          {teams && !teams.length && (
            <button className="chat-row team-make" onClick={onNewTeam}>
              <span className="team-mono">
                <Plus size={16} strokeWidth={2} />
              </span>
              <span className="chat-row-text">
                <span className="chat-row-top">
                  <b>Make your first team</b>
                </span>
                <span className="chat-row-sub">A group chat for the people you work with</span>
              </span>
            </button>
          )}
          <div className="chat-group">
            <span>Direct messages</span>
          </div>
          <button className="chat-row" onClick={() => onGo('ask')}>
            <TentTile size={40} />
            <span className="chat-row-text">
              <span className="chat-row-top">
                <b>Tentey</b>
              </span>
              <span className="chat-row-sub">Ask about your day, your meetings and your team</span>
            </span>
          </button>
          {dms === null &&
            !failed &&
            [0, 1, 2].map((i) => (
              <div key={i} className="chat-row chat-skel" aria-hidden="true">
                <i className="av" />
                <span>
                  <i />
                  <i />
                </span>
              </div>
            ))}
          {failed && (
            <p className="chat-note">
              Couldn’t load your chats.{' '}
              <button className="link" onClick={refresh}>
                Try again
              </button>
            </p>
          )}
          {dms?.map((d) => {
            const name = displayName(d.partner);
            const c = countOf(chatKey(d.id, null, true));
            const muted = levelFor(d.id) === 'none';
            return (
              <button key={d.id} className={`chat-row ${d.id === open && !composing && !openTeam ? 'on' : ''} ${c.unread ? 'new' : ''} ${muted ? 'muted' : ''}`} onClick={() => pick(d.id)}>
                <Monogram text={d.partner?.name || d.partner?.username || '?'} photo={d.partner?.photo} />
                <span className="chat-row-text">
                  <span className="chat-row-top">
                    <b>{name}</b>
                    {d.last && <time>{when(d.last.at)}</time>}
                  </span>
                  <span className="chat-row-sub">{preview(d, userId)}</span>
                </span>
                <Unread count={c} muted={muted} />
              </button>
            );
          })}
        </div>
      </div>
      <div className="chat-main">
        <div className="chat-swap" key={composing ? 'new' : (openTeam?.id ?? current?.id ?? 'blank')}>
        {composing ? (
          <NewMessage
            userId={userId}
            canMessage={!!me}
            onCancel={() => setComposing(false)}
            onOpen={(id) => {
              refresh();
              pick(id);
            }}
          />
        ) : openTeam ? (
          <TeamChat key={openTeam.id} team={openTeam} userId={userId} visible={active} onSent={refresh} />
        ) : current ? (
          <Conversation key={current.id} dm={current} userId={userId} visible={active} onSent={refresh} />
        ) : (
          <div className="chat-blank">
            <span className="tile">
              <TentIcon size={22} />
            </span>
            <b>{dms?.length ? 'Pick a chat' : 'No chats yet'}</b>
            <p>{me ? 'Start one with anyone on Tentey by their @username.' : 'Choose your @username on your iPhone to message people.'}</p>
            {me && (
              <button className="btn primary" onClick={() => setComposing(true)}>
                New message
              </button>
            )}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Tasks ---------- */

/** A task in the chat: what, who, when, and a circle anyone can tick. */
function TaskView({ card, done, doneBy, canUndo, onToggle }: { card: TaskCard; done: boolean; doneBy: string | null; canUndo: boolean; onToggle: () => void }) {
  const who = card.assignee ? personById(card.assignee) : null;
  const due = dueLabel(card.due);
  const locked = done && !canUndo;
  return (
    <div className={`task ${done ? 'done' : ''}`}>
      <button
        className="task-check"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? 'Done' : 'Mark done'}
        title={locked ? `Done by ${doneBy}. Only they can undo it.` : done ? 'Mark not done' : 'Mark done'}
        onClick={() => !locked && onToggle()}
      >
        <Check size={12} strokeWidth={3} />
      </button>
      <div className="task-main">
        <span className="task-kind">Task</span>
        <b className="task-title">{card.title}</b>
        <div className="task-meta">
          {who ? (
            <span className="task-who">
              <i>{initials(displayName(who))}</i>
              {displayName(who)}
            </span>
          ) : (
            <span className="task-who none">Anyone</span>
          )}
          {due && (
            <span className={`task-due ${!done && due.late ? 'late' : ''} ${!done && due.soon ? 'soon' : ''}`}>
              <CalendarDays size={12} />
              {!done && due.late ? `Overdue · ${due.text}` : due.text}
            </span>
          )}
          {done && <span className="task-doneby">Done{doneBy ? ` by ${doneBy}` : ''}</span>}
        </div>
      </div>
    </div>
  );
}

/** Writing a task: what needs doing, who, and by when. Enter adds it, Escape closes. */
function TaskComposer({ people, userId, onCancel, onAdd }: { people: string[]; userId: string; onCancel: () => void; onAdd: (t: { title: string; assignee: string | null; due: string | null }) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [assignee, setAssignee] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [picking, setPicking] = useState(false);
  // "Friday" only while it's this week's Friday still to come (not today, not tomorrow, not next week's).
  const friday = nextWeekday(5);
  const fridaySoon = (dueLabel(friday)?.text ?? '').length > 0 && Date.parse(friday) - Date.parse(today()) <= 6 * 864e5;
  const DAYS: { v: string | null; label: string }[] = [
    { v: null, label: 'No date' },
    { v: today(), label: 'Today' },
    { v: inDays(1), label: 'Tomorrow' },
    ...(fridaySoon && friday !== inDays(1) ? [{ v: friday, label: 'Friday' }] : []),
    { v: nextWeekday(1), label: 'Next week' },
  ];
  const custom = due && !DAYS.some((d) => d.v === due);
  async function add() {
    if (!title.trim() || busy) return setProblem(title.trim() ? '' : 'Say what needs doing.');
    setBusy(true);
    setProblem('');
    try {
      await onAdd({ title, assignee, due });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t add the task.');
      setBusy(false);
    }
  }
  const order = [userId, ...people.filter((p) => p !== userId)];
  return (
    <div className="task-new" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onCancel())}>
      <div className="task-new-top">
        <CircleCheck size={16} />
        <input
          autoFocus
          value={title}
          maxLength={200}
          placeholder="What needs doing?"
          onChange={(e) => {
            setTitle(e.target.value);
            setProblem('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void add();
            }
          }}
        />
      </div>
      <div className="task-new-row">
        <span className="task-new-label">Who</span>
        <select className="chip-select" value={assignee ?? ''} onChange={(e) => setAssignee(e.target.value || null)} aria-label="Who’s doing it">
          <option value="">Anyone</option>
          {order.map((id) => (
            <option key={id} value={id}>
              {id === userId ? 'Me' : displayName(personById(id))}
            </option>
          ))}
        </select>
        <span className="task-new-label">When</span>
        <div className="task-days" role="radiogroup" aria-label="Due">
          {DAYS.map((d) => (
            <button key={d.label} type="button" role="radio" aria-checked={due === d.v} className={due === d.v ? 'on' : ''} onClick={() => setDue(d.v)}>
              {d.label}
            </button>
          ))}
          <span className="task-date-wrap">
            <button type="button" className={`task-date ${custom ? 'on' : ''} ${picking ? 'open' : ''}`} aria-haspopup="dialog" aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
              <CalendarDays size={13} />
              {custom ? dueLabel(due)!.text : 'Pick a day'}
            </button>
            {picking && (
              <DayPicker
                value={due}
                min={today()}
                onClose={() => setPicking(false)}
                onPick={(d) => {
                  setDue(d);
                  setPicking(false);
                }}
              />
            )}
          </span>
        </div>
      </div>
      <div className="task-new-foot">
        {problem ? <span className="error">{problem}</span> : <span className="task-new-hint">Anyone here can tick it off.</span>}
        <button className="btn secondary" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void add()} disabled={busy || !title.trim()}>
          {busy ? <Loader2 size={14} className="spin" /> : 'Add task'}
        </button>
      </div>
    </div>
  );
}

const ADDED = 'tentey.tasksAdded';
const addedLists = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(ADDED) ?? '[]') as string[];
  } catch {
    return [];
  }
};

/* ---------- New message: find someone by @username ---------- */

function NewMessage({ userId, canMessage, onCancel, onOpen }: { userId: string; canMessage: boolean; onCancel: () => void; onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Person[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const term = q.trim().replace(/^@/, '');
    if (term.length < 2) return setFound(null);
    let live = true;
    const t = setTimeout(() => {
      findPeople(term, userId)
        .then((r) => live && setFound(r))
        .catch(() => live && setFound([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, userId]);

  async function open(p: Person) {
    setBusy(p.id);
    setError('');
    try {
      onOpen(await startDm(p));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t open the chat.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="chat-new">
      <div className="chat-new-head">
        <h2>New message</h2>
        <button className="icon-pill" onClick={onCancel} aria-label="Close">
          <X size={16} />
        </button>
      </div>
      {!canMessage ? (
        <p className="chat-note">Choose your @username on your iPhone first, then you can message people here.</p>
      ) : (
        <>
          <label className="chat-search">
            <span className="at">@</span>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="username" spellCheck={false} />
            <Search size={15} />
          </label>
          <p className="chat-hint">Type their @username. Tentey joins every chat, so you can ask it things together.</p>
          {error && <p className="error">{error}</p>}
          <div className="chat-found">
            {found?.map((p) => (
              <button key={p.id} className="chat-row" onClick={() => void open(p)} disabled={!!busy}>
                <Monogram text={p.name || p.username} photo={p.photo} />
                <span className="chat-row-text">
                  <span className="chat-row-top">
                    <b>{p.name?.trim() || `@${p.username}`}</b>
                  </span>
                  <span className="chat-row-sub">@{p.username}</span>
                </span>
                {busy === p.id && <Loader2 size={16} className="spin" />}
              </button>
            ))}
            {found && !found.length && <p className="chat-note">No one by that username yet.</p>}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- One conversation ---------- */

function explain(res: { status: number; code?: string }, who: string): string {
  if (res.status === 429 && res.code === 'daily') return 'You’ve reached today’s limit for this. It resets tomorrow.';
  if (res.status === 429) return `${who} is busy. Try again in a minute.`;
  if (res.status === 402) return `${who} needs a Tentey subscription.`;
  if (res.status === 0) return 'Couldn’t reach Tentey. Check your connection.';
  return `${who} couldn’t answer just now. Try again in a moment.`;
}

type ConvoProps = {
  dm: Dm;
  team?: Team;
  /** In a team: the channel shown (null is General), its agents, and an @name to drop into the box. */
  channel?: string | null;
  where?: string;
  agents?: Agent[];
  mention?: { slug: string; at: number } | null;
  userId: string;
  visible: boolean;
  onSent: () => void;
};

function Conversation({ dm, team, channel = null, where, agents, mention, userId, visible, onSent }: ConvoProps) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [hide, setHide] = useState<{ people: Set<string>; messages: Set<string> }>({ people: new Set(), messages: new Set() });
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [thinking, setThinking] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [openReplies, setOpenReplies] = useState<Set<string>>(new Set());
  const [tasking, setTasking] = useState(false);
  const [addedFrom, setAddedFrom] = useState<string[]>(addedLists);
  // Photos and PDFs waiting to go with the next message.
  const files = useChatFiles();
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // The hint in the empty box is measured against the box's width, so it's always one line: the
  // whole hint when it fits, then just "Message <name>", then the name cut short with an ellipsis.
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setRoom(e?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const partner = dm.partner;
  const first = team ? (where ?? team.name) : (partner?.name?.trim() || partner?.username || 'them').split(/\s+/)[0]!;
  const hint = useMemo(() => {
    const el = input.current;
    const font = el ? getComputedStyle(el).font : '';
    const options = replyTo ? ['Reply, or @ an agent', 'Reply'] : [`Message ${first}, or type @ for an agent`, `Message ${first}`];
    if (!room || !font) return options[0]!;
    const fits = (t: string) => textWidth(t, font) <= room - 2;
    const whole = options.find(fits);
    if (whole) return whole;
    let name = first;
    while (name.length > 1 && !fits(`Message ${name}…`)) name = name.slice(0, -1).trimEnd();
    return replyTo ? 'Reply' : `Message ${name}…`;
  }, [room, first, replyTo]);
  const callable = useMemo<Agent[]>(() => agents ?? GALLERY.filter((a) => AGENTS[a.slug]), [agents]);
  // In a team, the people in it can be @mentioned too: they get a notification.
  const teammates = useMemo<(Agent & { person?: boolean })[]>(
    () =>
      (team?.members ?? [])
        .filter((id) => id !== userId)
        .map((id) => personById(id))
        .filter((p): p is Person => !!p?.username)
        .map((p) => ({ slug: p.username, name: displayName(p), description: displayName(p), custom: false, person: true })),
    [team, userId],
  );
  const [pick, setPick] = useState(0);
  // Typing @ at the end of the box lists the people and agents that start with what follows it.
  const asking = /(?:^|\s)@([a-z0-9_.-]*)$/i.exec(draft);
  const term = asking?.[1]?.toLowerCase() ?? '';
  const starts = (a: Agent) => a.slug.startsWith(term) || a.name.toLowerCase().startsWith(term) || a.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(term));
  const suggest: (Agent & { person?: boolean })[] = asking ? [...teammates.filter(starts), ...callable.filter(starts)].slice(0, 7) : [];
  useEffect(() => setPick(0), [asking?.[1]]);
  const useAgent = (slug: string) => {
    setDraft((d) => d.replace(/@([a-z0-9_.-]*)$/i, `@${slug} `));
    input.current?.focus();
  };
  useEffect(() => {
    if (!mention) return;
    setDraft((d) => (new RegExp(`@${mention.slug}\\b`, 'i').test(d) ? d : `@${mention.slug} ${d}`));
    input.current?.focus();
  }, [mention]);

  useEffect(() => {
    let live = true;
    void loadMessages(dm.id, channel)
      .then((m) => live && setMessages(m))
      .catch(() => live && setMessages([]));
    void loadReactions(dm.id).then((r) => live && setReactions(r));
    void hidden().then((h) => live && setHide(h));
    const stop = watchChat(dm.id, {
      insert: (m) => {
        setMessages((all) => (all && !all.some((x) => x.id === m.id) ? [...all, m] : all));
        if (m.agent) setThinking((t) => (t === m.agent ? null : t));
      },
      update: (m) => setMessages((all) => all?.map((x) => (x.id === m.id ? { ...x, pinned_at: m.pinned_at } : x)) ?? all),
      remove: (id) => setMessages((all) => all?.filter((x) => x.id !== id && x.reply_to !== id) ?? all),
      reactions: () => void loadReactions(dm.id).then((r) => live && setReactions(r)),
    }, channel);
    return () => {
      live = false;
      stop();
    };
  }, [dm.id, channel]);

  const shown = useMemo(() => (messages ?? []).filter((m) => !hide.messages.has(m.id) && !(m.author && hide.people.has(m.author))), [messages, hide]);
  const top = shown.filter((m) => !m.reply_to);
  const repliesOf = useMemo(() => {
    const by = new Map<string, Message[]>();
    for (const m of shown) if (m.reply_to) by.set(m.reply_to, [...(by.get(m.reply_to) ?? []), m]);
    return by;
  }, [shown]);

  // Read only while it's on screen with the window in front; nothing alerts for it meanwhile.
  const key = team ? chatKey(team.id, channel, false) : chatKey(dm.id, null, true);
  const front = useWindowFront();
  const reading = visible && front;
  const newest = shown[shown.length - 1];
  useEffect(() => {
    setLooking(key, reading);
    return () => setLooking(key, false);
  }, [key, reading]);
  useEffect(() => {
    if (reading && newest) seeChat(key, newest.created_at);
  }, [reading, newest, key]);
  // A "New" line above the first message you hadn't seen. It stays put while you read, and moves
  // to what came in while you were away when you come back.
  const [since, setSince] = useState(() => seenAt(key));
  useEffect(() => {
    if (!reading) setSince(seenAt(key));
  }, [reading, key]);
  const firstNew = top.find((m) => m.created_at > since && m.author !== userId)?.id ?? null;
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [top.length, thinking]);
  useEffect(() => {
    if (visible) input.current?.focus();
  }, [visible, dm.id]);

  const byMessage = useMemo(() => {
    const by = new Map<string, Map<string, Reaction[]>>();
    for (const r of reactions) {
      const m = by.get(r.message_id) ?? new Map<string, Reaction[]>();
      m.set(r.emoji, [...(m.get(r.emoji) ?? []), r]);
      by.set(r.message_id, m);
    }
    return by;
  }, [reactions]);

  async function submit() {
    const body = draft.trim();
    if ((!body && !files.pending.length) || files.sending) return;
    const agent = calledAgent(body, callable.map((a) => a.slug));
    const parent = replyTo;
    setDraft('');
    setReplyTo(null);
    setProblem('');
    files.setProblem('');
    let id: string;
    try {
      const saved = await send(dm.id, body, parent?.id ?? null, channel, await files.sendAll(dm.id));
      files.clear();
      id = saved.id;
      setSince(saved.created_at);
      setMessages((all) => (all && !all.some((x) => x.id === saved.id) ? [...all, saved] : all));
      if (parent) setOpenReplies((s) => new Set(s).add(parent.id));
    } catch (e) {
      setDraft(body);
      setReplyTo(parent);
      setProblem(e instanceof Error && e.message !== 'Couldn’t send' ? e.message : 'Couldn’t send. Try again.');
      return;
    }
    onSent();
    if (!agent) return;
    if (loadPrefs(userId).aiConsent !== true) {
      setProblem(`${agentName(agent)} is off on this computer. Turn on Tentey’s AI in your account to call it in.`);
      return;
    }
    setThinking(agent);
    expectAnswer(key, agent);
    const res = await callAgent(dm.id, id, agent);
    if (!res.ok) {
      setThinking(null);
      setProblem(explain(res, agentName(agent)));
    } else setTimeout(() => setThinking((t) => (t === agent ? null : t)), 1500);
  }

  // Who a task here can go to: the team, or the two of you.
  const people = team ? team.members : [userId, ...(dm.partner ? [dm.partner.id] : [])];
  async function addTask(t: { title: string; assignee: string | null; due: string | null }) {
    const saved = await postTask(dm.id, channel, t);
    setMessages((all) => (all && !all.some((x) => x.id === saved.id) ? [...all, saved] : all));
    setSince(saved.created_at);
    setTasking(false);
    onSent();
  }
  /** The Tasks agent's list, posted as one task card each. */
  async function addFromList(m: Message) {
    const list = tasksFromList(m.body, people);
    if (!list.length) return;
    const next = [...addedFrom, m.id].slice(-200);
    setAddedFrom(next);
    localStorage.setItem(ADDED, JSON.stringify(next));
    try {
      for (const t of list) await addTask(t);
    } catch {
      setProblem('Couldn’t add all of them. Try again.');
    }
  }

  async function toggle(m: Message, emoji: string, mine: boolean) {
    try {
      if (mine) await removeReaction(m.id, userId, emoji);
      else await addReaction(m.id, emoji);
      setReactions(await loadReactions(dm.id));
    } catch {
      setProblem('Couldn’t react to that.');
    }
  }

  async function remove(m: Message) {
    if (!window.confirm(`Delete this message?\n\nIt’s removed for everyone in the chat${repliesOf.get(m.id)?.length ? ', with any replies under it' : ''}.`)) return;
    try {
      await removeMessage(m.id, m.attachments);
      setMessages((all) => all?.filter((x) => x.id !== m.id && x.reply_to !== m.id) ?? all);
      onSent();
    } catch {
      setProblem('Couldn’t delete that.');
    }
  }

  function bubble(m: Message, prev: Message | undefined, nested = false) {
    const mine = m.author === userId;
    const author = m.agent || mine ? null : personById(m.author);
    const who = m.agent ? agentName(m.agent) : mine ? 'You' : displayName(author);
    const gap = !prev || prev.author !== m.author || prev.agent !== m.agent || Date.parse(m.created_at) - Date.parse(prev.created_at) > 10 * 60_000;
    const pills = byMessage.get(m.id);
    const replies = nested ? [] : (repliesOf.get(m.id) ?? []);
    const expanded = openReplies.has(m.id);
    return (
      <Fragment key={m.id}>
        <div className={`msg ${mine ? 'mine' : ''} ${m.agent ? 'agent' : ''} ${gap ? 'gap' : ''} ${!nested && isForMe(m) ? 'forme' : ''}`}>
          {gap && (
            <div className="msg-by">
              {m.agent && <TentIcon size={13} />}
              {!m.agent && !mine && <Monogram text={who} photo={author?.photo} size={18} />}
              <b>{who}</b>
              {m.agent && <span className="tag">agent</span>}
              <span>{clockTime(m.created_at)}</span>
              {m.pinned_at && !nested && <span className="tag">Pinned</span>}
            </div>
          )}
          {m.note && (
            <div
              className={`msg-note ${m.note.doc ? 'live' : ''}`}
              {...(m.note.doc ? { role: 'button', tabIndex: 0, title: 'Open and edit with your team', onClick: () => sendCommand('open-live-doc', m.note!.doc), onKeyDown: (e: ReactKeyboardEvent) => e.key === 'Enter' && sendCommand('open-live-doc', m.note!.doc) } : {})}
            >
              <FileText size={15} />
              <span>
                <small>{m.note.doc ? (m.note.docKind === 'sheet' ? 'Live sheet' : 'Live page') : m.agent ? 'Note' : 'Shared note'}</small>
                <b>{m.note.title || 'Untitled'}</b>
                {m.note.summary && <span>{m.note.summary.replace(/\*\*/g, '')}</span>}
              </span>
            </div>
          )}
          {m.attachments?.length ? <MessageFiles files={m.attachments} /> : null}
          {isTask(m) &&
            (() => {
              const ticks = pills?.get(DONE) ?? [];
              const byMe = ticks.some((r) => r.user_id === userId);
              const first = ticks[0];
              const doneBy = first ? (first.user_id === userId ? 'you' : displayName(personById(first.user_id))) : null;
              return <TaskView card={m.card} done={ticks.length > 0} doneBy={doneBy} canUndo={byMe} onToggle={() => void toggle(m, DONE, byMe)} />;
            })()}
          {m.body.trim() && !isTask(m) && (
            <div className="msg-body">
              {m.agent ? (
                m.body
                  .trim()
                  .split('\n')
                  .map((line, i) =>
                    /^\s*[-•*]\s+/.test(line) ? (
                      <div key={i} className="msg-li">
                        <Rich text={line.replace(/^\s*[-•*]\s+/, '')} />
                      </div>
                    ) : line.trim() ? (
                      <p key={i}>
                        <Rich text={line} />
                      </p>
                    ) : null,
                  )
              ) : (
                m.body
              )}
            </div>
          )}
          {m.card?.type === 'event' && (
            <div className="msg-event">
              <b>{m.card.title}</b>
              <span>
                {new Date(m.card.start).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                {m.card.location ? ` · ${m.card.location}` : ''}
              </span>
            </div>
          )}
          {m.card?.type === 'tasks' && <TaskListCard messageId={m.id} card={m.card} me={userId} from={who} checked={Boolean(pills?.get('✅')?.some((r) => r.user_id === userId))} />}
          {m.agent === 'tasks' && !nested && tasksFromList(m.body, people).length > 0 && (
            <button className="msg-make-tasks" disabled={addedFrom.includes(m.id)} onClick={() => void addFromList(m)}>
              <ListChecks size={14} />
              {addedFrom.includes(m.id) ? 'Added as tasks' : `Add ${tasksFromList(m.body, people).length === 1 ? 'it as a task' : `these ${tasksFromList(m.body, people).length} as tasks`}`}
            </button>
          )}
          {pills && [...pills.keys()].some((e) => !(isTask(m) && e === DONE)) && (
            <div className="msg-pills">
              {[...pills].filter(([emoji]) => !(isTask(m) && emoji === DONE)).map(([emoji, rs]) => {
                const minePill = rs.some((r) => r.user_id === userId);
                return (
                  <button key={emoji} className={`pill ${minePill ? 'on' : ''}`} onClick={() => void toggle(m, emoji, minePill)}>
                    {emoji} {rs.length}
                  </button>
                );
              })}
            </div>
          )}
          <div className="msg-tools">
            {m.note && (
              <NotePdfTool
                note={{ ...m.note, id: m.note.id ?? m.id, title: m.note.title || 'Untitled' } as Snapshot}
                teamId={dm.id}
                channel={channel}
                onSent={(saved) => (setMessages((all) => (all && !all.some((x) => x.id === saved.id) ? [...all, saved] : all)), onSent())}
                onProblem={setProblem}
              />
            )}
            {!nested && (
              <button
                onClick={() => {
                  setReplyTo(m);
                  input.current?.focus();
                }}
                title="Reply"
                aria-label="Reply"
              >
                <CornerDownRight size={14} />
              </button>
            )}
            {mine && (
              <button onClick={() => void remove(m)} title="Delete" aria-label="Delete">
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
        {replies.length > 0 && (
          <button
            className={`msg-replies ${mine ? 'mine' : ''}`}
            onClick={() =>
              setOpenReplies((s) => {
                const n = new Set(s);
                if (n.has(m.id)) n.delete(m.id);
                else n.add(m.id);
                return n;
              })
            }
          >
            {expanded ? 'Hide replies' : replies.length === 1 ? '1 reply' : `${replies.length} replies`}
          </button>
        )}
        {expanded && <div className="msg-thread">{replies.map((r, i) => bubble(r, replies[i - 1], true))}</div>}
      </Fragment>
    );
  }

  return (
    <div className={`convo ${files.dragging ? 'dropping' : ''}`} {...files.drop}>
      {team ? null : (
        <header className="convo-head">
          <Monogram text={partner?.name || partner?.username || '?'} photo={partner?.photo} size={34} />
          <span>
            <b>{displayName(partner)}</b>
            {partner?.username && <small>@{partner.username}</small>}
          </span>
        </header>
      )}
      <div className="convo-scroll" ref={scroller}>
        {messages === null ? (
          <div className="chat-wait">
            <Loader2 size={16} className="spin" />
          </div>
        ) : !top.length ? (
          <p className="convo-empty">
            {team
              ? channel
                ? `This is the start of ${where}. Everyone in ${team.name} can see it. Type @ to bring in an agent.`
                : `This is the start of ${team.name}. Invite people with the link up top, share notes from your meetings, and type @ to bring in an agent.`
              : 'Say hi. Tentey is here too: type @tentey to ask it anything, set up a time, or write something up for you both.'}
          </p>
        ) : (
          top.map((m, i) => (
            <Fragment key={m.id}>
              {m.id === firstNew && i > 0 && (
                <div className="new-line" role="separator" aria-label="New messages">
                  <span>New</span>
                </div>
              )}
              {bubble(m, m.id === firstNew ? undefined : top[i - 1])}
            </Fragment>
          ))
        )}
        {thinking && (
          <div className="msg agent gap thinking">
            <div className="msg-by">
              <TentIcon size={13} />
              <b>{agentName(thinking)}</b>
              <span>is reading the chat…</span>
            </div>
          </div>
        )}
      </div>
      <div className="composer-wrap">
        {(problem || files.problem) && <p className="error convo-problem">{problem || files.problem}</p>}
        <FileTray pending={files.pending} sending={files.sending} onRemove={files.remove} />
        {replyTo && (
          <div className="replying">
            <CornerDownRight size={13} />
            <span>
              Replying to <b>{replyTo.agent ? agentName(replyTo.agent) : replyTo.author === userId ? 'yourself' : displayName(personById(replyTo.author))}</b>
            </span>
            <button onClick={() => setReplyTo(null)} aria-label="Cancel reply">
              <X size={13} />
            </button>
          </div>
        )}
        {tasking && <TaskComposer people={people} userId={userId} onCancel={() => setTasking(false)} onAdd={addTask} />}
        {suggest.length > 0 && (
          <div className="mention-list" role="listbox" aria-label="People and agents">
            {suggest.map((a, i) => (
              <button
                key={(a.person ? 'p:' : 'a:') + a.slug}
                role="option"
                aria-selected={i === pick}
                className={`mention ${i === pick ? 'on' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  useAgent(a.slug);
                }}
                onMouseEnter={() => setPick(i)}
              >
                <span className={`mention-mark ${a.person ? 'person' : ''}`}>{a.person ? initials(a.name) : a.custom ? a.name[0]?.toUpperCase() : <TentIcon size={12} />}</span>
                <b>@{a.slug}</b>
                <span>{a.person ? a.name : a.description || a.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="composer chat-composer">
          {files.input}
          <AttachButton onClick={files.pick} disabled={files.sending} />
          <button
            className="composer-tent"
            title="Mention Tentey"
            aria-label="Mention Tentey"
            onClick={() => {
              setDraft((d) => (/@tentey\b/i.test(d) ? d : `@tentey ${d}`));
              input.current?.focus();
            }}
          >
            <TentIcon size={16} />
          </button>
          <button className={`composer-tent composer-task ${tasking ? 'on' : ''}`} title="New task" aria-label="New task" aria-pressed={tasking} onClick={() => setTasking((t) => !t)}>
            <CircleCheck size={16} />
          </button>
          <textarea
            ref={input}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={files.onPaste}
            onKeyDown={(e) => {
              if (suggest.length) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : suggest.length - 1)) % suggest.length);
                  return;
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault();
                  useAgent(suggest[pick]!.slug);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
              if (e.key === 'Escape' && replyTo) setReplyTo(null);
            }}
            placeholder={hint}
          />
          <button className="send" onClick={() => void submit()} disabled={(!draft.trim() && !files.pending.length) || files.sending} aria-label="Send">
            <ArrowUp size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}


/** Copies the team's invite link, made the first time anyone asks. */
function InviteButton({ teamId }: { teamId: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'copied' | 'failed'>('idle');
  async function copy() {
    setState('busy');
    try {
      await window.tentey.clipboard.write(await teamInviteLink(teamId));
      setState('copied');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 1800);
  }
  return (
    <button className="btn secondary team-invite" onClick={() => void copy()} disabled={state === 'busy'} title="Copy a link anyone can use to join">
      {state === 'copied' ? <Check size={14} /> : state === 'busy' ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />}
      <span className="head-label">
        {state === 'copied' ? 'Link copied' : state === 'failed' ? 'Couldn’t copy' : 'Invite'}
        {(state === 'idle' || state === 'busy') && <span className="wide"> people</span>}
      </span>
    </button>
  );
}

/* ---------- A team: its header, channels and agents, then the chat ---------- */

function TeamChat({ team, userId, visible, onSent }: { team: Team; userId: string; visible: boolean; onSent: () => void }) {
  const { channels, add: addChannel } = useChannels(team.id);
  const [channel, setChannel] = useState<string | null>(() => lastChannel(team.id));
  const [adding, setAdding] = useState(false);
  const [agents, setAgents] = useState<Agent[]>(GALLERY);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [mention, setMention] = useState<{ slug: string; at: number } | null>(null);
  useInbox();
  // A notification for one of this team's channels was clicked: show that channel.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ teamId: string; channelId: string | null }>).detail;
      if (d.teamId === team.id) setChannel(d.channelId);
    };
    window.addEventListener('tentey:open-channel', on);
    return () => window.removeEventListener('tentey:open-channel', on);
  }, [team.id]);

  const reloadAgents = useCallback(() => {
    void loadAgents(team.id)
      .then((a) => {
        nameAgents(a);
        setAgents(a);
      })
      .catch(() => {});
  }, [team.id]);
  useEffect(reloadAgents, [reloadAgents]);

  // A channel deleted on another device takes you back to General.
  const current: Channel | null = channel ? (channels.find((c) => c.id === channel) ?? null) : null;
  useEffect(() => {
    if (channel && channels.length && !current) setChannel(null);
  }, [channel, channels, current]);

  const go = (id: string | null) => {
    setChannel(id);
    rememberChannel(team.id, id);
  };

  return (
    <div className="team-chat">
      <header className="convo-head team-head">
        <button className="team-who" onClick={() => setMembersOpen(true)} title="See who’s in the team">
          <TeamTile team={team} size={34} />
          <span>
            <b>{team.name}</b>
            <small>{whoIsIn(team, userId)}</small>
          </span>
        </button>
        <div className="team-head-actions">
          <BellMenu team={team} channel={channel} channelName={current ? current.name : 'general'} />
          <button className="head-btn" onClick={() => setMembersOpen(true)} title="Who’s in the team">
            <UsersRound size={14} />
            {team.members.length}
          </button>
          <button className="head-btn" onClick={() => setAgentsOpen(true)} title="This team’s agents">
            <Sparkles size={14} />
            <span className="head-label">Agents</span>
          </button>
          <InviteButton teamId={team.id} />
        </div>
      </header>
      <nav className="chan-bar" aria-label="Channels">
        {[{ id: null as string | null, name: 'general' }, ...channels].map((c) => {
          const k = chatKey(team.id, c.id, false);
          const n = channel === c.id ? { unread: 0, personal: 0 } : countOf(k);
          const muted = levelFor(k) === 'none';
          return (
            <button key={c.id ?? 'general'} className={`chan ${channel === c.id ? 'on' : ''} ${n.unread ? 'new' : ''} ${muted ? 'muted' : ''}`} onClick={() => go(c.id)}>
              <Hash size={12} strokeWidth={2.2} />
              {c.name}
              {n.personal ? <span className="chan-count">{n.personal > 99 ? '99+' : n.personal}</span> : n.unread && !muted ? <span className="chan-dot" aria-label="Unread" /> : null}
            </button>
          );
        })}
        {adding ? (
          <NewChannel
            teamId={team.id}
            existing={channels}
            onDone={(c) => {
              setAdding(false);
              if (c) {
                addChannel(c);
                go(c.id);
              }
            }}
          />
        ) : (
          <button className="chan add" onClick={() => setAdding(true)} title="New channel">
            <Plus size={13} strokeWidth={2.2} />
            Channel
          </button>
        )}
      </nav>
      <Conversation
        key={channel ?? 'general'}
        dm={{ id: team.id, createdAt: team.createdAt, partner: null, last: null }}
        team={team}
        channel={channel}
        where={current ? `#${current.name}` : team.name}
        agents={agents}
        mention={mention}
        userId={userId}
        visible={visible}
        onSent={onSent}
      />
      {membersOpen && <TeamMembers team={team} userId={userId} onClose={() => setMembersOpen(false)} />}
      {agentsOpen && (
        <TeamAgents
          team={team}
          agents={agents}
          onClose={() => setAgentsOpen(false)}
          onMade={reloadAgents}
          onUse={(slug) => {
            setAgentsOpen(false);
            setMention({ slug, at: Date.now() });
          }}
        />
      )}
    </div>
  );
}

const LEVELS: { level: Level; label: string; hint: string }[] = [
  { level: 'all', label: 'Every message', hint: 'A notification for each new message' },
  { level: 'mentions', label: 'Mentions, replies and tasks', hint: 'Only what’s for you' },
  { level: 'none', label: 'Nothing', hint: 'Muted. Still counted when you open it' },
];

/** The team's bell: what notifies you here, for the whole team and for the channel you're in. */
function BellMenu({ team, channel, channelName }: { team: Team; channel: string | null; channelName: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useInbox();
  const teamLevel = levelOf(team.id) ?? 'mentions';
  const own = levelOf(team.id, channel);
  const here = levelFor(chatKey(team.id, channel, false));
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  const Icon = here === 'none' ? BellOff : Bell;
  return (
    <div className="bell" ref={box}>
      <button className={`head-btn bell-btn ${here === 'none' ? 'off' : ''}`} onClick={() => setOpen((o) => !o)} title="Notifications for this team" aria-haspopup="menu" aria-expanded={open}>
        <Icon size={14} />
        <span className="head-label">{here === 'all' ? 'All' : here === 'none' ? 'Muted' : 'Mentions'}</span>
      </button>
      {open && (
        <div className="bell-menu" role="menu">
          <p className="bell-label">Notify me in {team.name}</p>
          {LEVELS.map((l) => (
            <button key={l.level} role="menuitemradio" aria-checked={teamLevel === l.level} className={`bell-item ${teamLevel === l.level ? 'on' : ''}`} onClick={() => setLevel(team.id, l.level)}>
              <i aria-hidden="true">{teamLevel === l.level && <Check size={13} strokeWidth={2.4} />}</i>
              <span>
                <b>{l.label}</b>
                <small>{l.hint}</small>
              </span>
            </button>
          ))}
          <p className="bell-label">#{channelName}</p>
          {[{ level: null as Level | null, label: 'Same as the team', hint: LEVELS.find((l) => l.level === teamLevel)!.label }, ...LEVELS].map((l) => {
            const on = own === l.level;
            return (
              <button key={l.level ?? 'team'} role="menuitemradio" aria-checked={on} className={`bell-item ${on ? 'on' : ''}`} onClick={() => setLevel(team.id, l.level, channel)}>
                <i aria-hidden="true">{on && <Check size={13} strokeWidth={2.4} />}</i>
                <span>
                  <b>{l.label}</b>
                  {l.level === null && <small>{l.hint}</small>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Name a channel right in the bar: Enter makes it, Escape or clicking away cancels. */
function NewChannel({ teamId, existing, onDone }: { teamId: string; existing: Channel[]; onDone: (c: Channel | null) => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const clean = cleanChannelName(name);
  async function make() {
    const p = channelNameProblem(clean, existing);
    if (p) return setProblem(p);
    setBusy(true);
    try {
      onDone(await createChannel(teamId, clean, existing));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t make the channel.');
      setBusy(false);
    }
  }
  return (
    <>
    <span className={`chan-new ${problem ? 'bad' : ''}`}>
      <Hash size={12} strokeWidth={2.2} />
      <input
        autoFocus
        placeholder="new-channel"
        value={name}
        maxLength={44}
        disabled={busy}
        onChange={(e) => {
          setName(e.target.value);
          setProblem('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void make();
          if (e.key === 'Escape') onDone(null);
        }}
        onBlur={() => !name.trim() && !busy && onDone(null)}
      />
      {busy ? <Loader2 size={13} className="spin" /> : clean && <kbd className="kbd">Enter</kbd>}
    </span>
    {problem && <span className="chan-problem">{problem}</span>}
    </>
  );
}
