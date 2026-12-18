/**
 * The notification pipeline. Every new message in your chats passes through here once:
 *
 * 1. It's sorted by what it means for you: a task for you, a mention, a reply to you, a direct
 *    message, an agent answering what you asked, or ordinary team chat.
 * 2. It's counted as unread where it lives (a direct message, or one channel of a team) until you
 *    look at that chat with the window in front. Everything for you counts as a number; team chat
 *    is only a dot.
 * 3. If it should reach you (your settings, the team's or channel's bell, not paused, not in a
 *    meeting, not the chat you're reading), it's shown: as a card in the corner while you're using
 *    Tentey, or as a system notification while you're not. A burst from one chat becomes one
 *    alert that counts up, and sound plays only for things that are for you.
 *
 * Who has read what, the bells and these settings are kept on this computer, as on the phone.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';

import { attachmentLine } from '@/lib/chatFiles';
import { agentName, calledAgent, displayName, type Message, personById, plainLine, profilesById } from '@/lib/chats';
import { notetakerState, onNotetaker } from '@/lib/notetaker';
import { supabase } from '@/lib/supabase';
import { dueLabel } from '@/lib/tasks';

export type Kind = 'task' | 'mention' | 'reply' | 'dm' | 'agent' | 'channel';
/** A team's or channel's bell: every message, only what's for you, or nothing. */
export type Level = 'all' | 'mentions' | 'none';
/** What one chat holds that you haven't seen: messages, and how many of them are for you. */
export type Count = { unread: number; personal: number };
export type Alert = {
  /** The chat it's in, as a key (see `chatKey`). */
  key: string;
  id: string;
  kind: Kind;
  title: string;
  /** For a system notification, which shows no more than a title and this. */
  body: string;
  /** For the card in the corner, which shows where separately: what it says (empty when previews are off). */
  text: string;
  /** Who wrote it, for the card's mark: a person's name, or an agent's. */
  from: string;
  agent: boolean;
  /** Where it is, for the card: "Sales · #design", or a person's name in a direct message. */
  where: string;
  teamId: string;
  channelId: string | null;
  dm: boolean;
  /** How many alerts this one stands for (a burst from one chat counts up). */
  count: number;
  at: number;
  /** Where clicking it goes, when that isn't the chat itself. */
  go?: string;
};

export type AlertPrefs = {
  dms: boolean;
  mentions: boolean;
  tasks: boolean;
  agents: boolean;
  /** Ordinary messages in teams and channels whose bell is set to All. */
  teams: boolean;
  sound: boolean;
  /** Show what the message says; off shows only who and where. */
  preview: boolean;
  /** Hold alerts while Tentey takes notes, then one summary when the meeting ends. */
  meetings: boolean;
  /** Paused until this time (ms), or 0. */
  pauseUntil: number;
};

const DEFAULTS: AlertPrefs = { dms: true, mentions: true, tasks: true, agents: true, teams: true, sound: true, preview: true, meetings: true, pauseUntil: 0 };

/* ---------- Where a message lives ---------- */

/** A direct message is its team id; a team's channel is "team/channel", with General as "team/general". */
export const chatKey = (teamId: string, channelId: string | null, dm: boolean) => (dm ? teamId : `${teamId}/${channelId ?? 'general'}`);
const teamOf = (key: string) => key.split('/')[0]!;

type Place = { dm: boolean; name: string; partner: string | null };
type Item = { id: string; at: string; personal: boolean };

/* ---------- Kept on this computer ---------- */

const read = <T,>(k: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? ({ ...fallback, ...(JSON.parse(v) as T) } as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* a full or blocked store just forgets */
  }
};

const SEEN = 'tentey.seen';
const SINCE = 'tentey.seenSince';
const LEVELS = 'tentey.levels';
const PREFS = 'tentey.alerts';

/** Messages from before this computer started counting are already read, so an old chat never lights up all at once. */
function since(): string {
  let s = localStorage.getItem(SINCE);
  if (!s) {
    s = new Date().toISOString();
    localStorage.setItem(SINCE, s);
  }
  return s;
}
/** When you last saw a chat. A team channel falls back to the team (the desktop kept one time per team before channels). */
export function seenAt(key: string): string {
  const all = read<Record<string, string>>(SEEN, {});
  const own = all[key] ?? (key.includes('/') ? all[teamOf(key)] : undefined) ?? '';
  const base = since();
  return own > base ? own : base;
}

let prefs: AlertPrefs = read(PREFS, DEFAULTS);
let levels: Record<string, Level> = read<Record<string, Level>>(LEVELS, {});

export const alertPrefs = () => prefs;
export function setAlertPrefs(p: Partial<AlertPrefs>) {
  prefs = { ...prefs, ...p };
  write(PREFS, prefs);
  changed();
}

/** A team's bell (General and every channel without its own), or a channel's own when `channelId` is given. */
export function levelOf(teamId: string, channelId?: string | null): Level | null {
  if (channelId !== undefined) return levels[chatKey(teamId, channelId, false)] ?? null;
  return levels[teamId] ?? null;
}
/** What actually applies in a chat: the channel's own bell, else the team's, else the default (direct messages: All; teams: Mentions). */
export function levelFor(key: string): Level {
  const place = places.get(teamOf(key));
  if (place?.dm) return levels[key] ?? 'all';
  return levels[key] ?? levels[teamOf(key)] ?? 'mentions';
}
/** Sets a team's bell, or one channel's (null puts the channel back to the team's). */
export function setLevel(teamId: string, level: Level | null, channelId?: string | null) {
  const k = channelId === undefined ? teamId : chatKey(teamId, channelId, false);
  const next = { ...levels };
  if (level) next[k] = level;
  else delete next[k];
  levels = next;
  write(LEVELS, levels);
  changed();
}

/* ---------- The store ---------- */

let me = '';
let username = '';
let first = '';
const places = new Map<string, Place>();
const channelNames = new Map<string, string>();
const unread = new Map<string, Item[]>();
/** Your own messages, so a reply to one is a reply to you. */
const mine = new Set<string>();
/** The newest messages in each chat, to tell when an agent is answering you. */
const recent = new Map<string, Message[]>();
/** Agents you called from this computer, by chat, with when. */
const asked = new Map<string, { agent: string; at: number }>();
let blocked = new Set<string>();

let version = 0;
const listeners = new Set<() => void>();
function changed() {
  version++;
  listeners.forEach((l) => l());
  queueBadge();
}

/** Re-renders when anything here changes; read counts with the functions below. */
export const useInbox = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );

export function countOf(key: string): Count {
  const items = unread.get(key) ?? [];
  return { unread: items.length, personal: items.filter((i) => i.personal).length };
}
/** A whole team: every channel added up. */
export function teamCount(teamId: string): Count {
  const out = { unread: 0, personal: 0 };
  for (const [k, items] of unread) {
    if (teamOf(k) !== teamId) continue;
    out.unread += items.length;
    out.personal += items.filter((i) => i.personal).length;
  }
  return out;
}
/** For the Chats button and the taskbar: things for you (a number), and whether anything else is unread (a dot). Muted chats stay out. */
export function totals(): { personal: number; unread: boolean } {
  let personal = 0;
  let any = false;
  for (const [k, items] of unread) {
    if (!items.length || levelFor(k) === 'none') continue;
    personal += items.filter((i) => i.personal).length;
    any = true;
  }
  return { personal, unread: any };
}

/** You've seen a chat up to `at`: its unread clears, and its notification leaves the Action Center. */
export function seeChat(key: string, at: string) {
  const all = read<Record<string, string>>(SEEN, {});
  if (!(all[key] && all[key]! >= at)) write(SEEN, { ...all, [key]: at });
  const items = unread.get(key);
  if (items?.length) {
    const left = items.filter((i) => i.at > at);
    if (left.length !== items.length) {
      unread.set(key, left);
      if (!left.length) {
        bursts.delete(key);
        window.tentey.alerts?.clear(key);
        dropToast(key);
      }
      changed();
    }
  }
}

/** The chat on screen with the window in front: nothing alerts for it, since you're reading it. */
let looking: string | null = null;
export function setLooking(key: string, on: boolean) {
  if (on) looking = key;
  else if (looking === key) looking = null;
}
const inFront = () => document.hasFocus() && document.visibilityState === 'visible';

/** You called an agent from here: its answer is for you. */
export function expectAnswer(key: string, agent: string) {
  asked.set(key, { agent, at: Date.now() });
}

/* ---------- What a message means for you ---------- */

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "@sam" as a word: not "@sam.k" or "@samuel" (other usernames), but "@sam." at the end of a sentence. */
const mentionsMe = (text: string) => !!username && new RegExp(`(?:^|[^a-z0-9_.@])@${esc(username)}(?![a-z0-9_]|\\.[a-z0-9_])`, 'i').test(text);
const EVERYONE = /(?:^|[^a-z0-9_.@])@(everyone|here|channel|team)\b/i;
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;
const TODO = /^\s*(?:[-*•]\s*)?(?:\[ \]|☐|todo\b|to-do\b|task\b|action item\b)/i;

/** A line that gives you something to do: a checklist line that @mentions you, or the Tasks agent naming you. */
function taskFor(m: Message): string | null {
  // A task card given to you.
  if (m.card?.type === 'task') return m.card.assignee === me ? m.card.title : null;
  for (const line of (m.body ?? '').split('\n')) {
    const named = mentionsMe(line) || (!!m.agent && first.length > 1 && new RegExp(`\\b${esc(first)}\\b`, 'i').test(line));
    if (!named) continue;
    if ((m.agent === 'tasks' && BULLET.test(line)) || TODO.test(line)) {
      // "- **Sam**: send the deck" and "TODO @sam send the deck" both read "Send the deck".
      const text = plainLine(line.replace(BULLET, '').replace(/^\s*(?:\[ \]|☐)\s*/, '').replace(/^(?:todo|to-do|task|action item)\s*[:-]?\s*/i, ''))
        .replace(new RegExp(`^(?:@${esc(username || '\u0000')}|${esc(first || '\u0000')})\\b\\s*[:,-]?\\s*`, 'i'), '')
        .replace(new RegExp(`^@${esc(username || '\u0000')}\\s*`, 'i'), '');
      return text ? text[0]!.toUpperCase() + text.slice(1) : plainLine(line);
    }
  }
  return null;
}

/** An agent answering what you asked: you called it in this chat in the last ten minutes. */
function answersMe(m: Message, key: string): boolean {
  if (!m.agent) return false;
  const mineAsk = asked.get(key);
  if (mineAsk && mineAsk.agent === m.agent && Date.now() - mineAsk.at < 10 * 60_000) return true;
  const before = recent.get(key) ?? [];
  for (let i = before.length - 1; i >= 0; i--) {
    const x = before[i]!;
    if (!x.author || x.id === m.id) continue;
    if (calledAgent(x.body ?? '', [m.agent]) !== m.agent) continue;
    return x.author === me && Date.parse(m.created_at) - Date.parse(x.created_at) < 10 * 60_000;
  }
  return false;
}

function kindOf(m: Message, key: string, place: Place): { kind: Kind; task: string | null } {
  const task = taskFor(m);
  if (task) return { kind: 'task', task };
  if (answersMe(m, key)) return { kind: 'agent', task: null };
  if (place.dm) return { kind: 'dm', task: null };
  if (mentionsMe(m.body ?? '') || EVERYONE.test(m.body ?? '')) return { kind: 'mention', task: null };
  if (m.reply_to && mine.has(m.reply_to)) return { kind: 'reply', task: null };
  return { kind: 'channel', task: null };
}
const PERSONAL: Record<Kind, boolean> = { task: true, mention: true, reply: true, dm: true, agent: true, channel: false };

/** Whether this message is for you, for marking it in the chat. */
export function isForMe(m: Message): boolean {
  if (!m || m.author === me) return false;
  return !!taskFor(m) || mentionsMe(m.body ?? '') || EVERYONE.test(m.body ?? '');
}

function remember(key: string, m: Message) {
  const list = recent.get(key) ?? [];
  if (list.some((x) => x.id === m.id)) return;
  list.push(m);
  if (list.length > 40) list.shift();
  recent.set(key, list);
  if (m.author === me) mine.add(m.id);
}

/* ---------- Loading what's unread ---------- */

type Row = { teams: { id: string; name: string; kind?: string } | { id: string; name: string; kind?: string }[] | null; accepted?: boolean };

async function loadPlaces(): Promise<void> {
  const ask = (cols: string) => supabase.from('team_members').select(cols).eq('user_id', me);
  let { data, error } = await ask('accepted, teams ( id, name, kind )');
  if (error && /accepted/i.test(error.message ?? '')) ({ data, error } = await ask('teams ( id, name, kind )'));
  if (error) throw error;
  const teams = ((data ?? []) as unknown as Row[])
    .filter((r) => r.accepted !== false)
    .map((r) => (Array.isArray(r.teams) ? r.teams[0] : r.teams))
    .filter((t): t is { id: string; name: string; kind?: string } => !!t);
  const ids = teams.map((t) => t.id);
  const [{ data: members }, { data: chans }] = ids.length
    ? await Promise.all([
        supabase.from('team_members').select('team_id, user_id').in('team_id', ids),
        supabase.from('team_channels').select('id, team_id, name').in('team_id', ids),
      ])
    : [{ data: [] }, { data: [] }];
  const partner = new Map<string, string>();
  for (const r of (members ?? []) as { team_id: string; user_id: string }[]) if (r.user_id !== me) partner.set(r.team_id, r.user_id);
  await profilesById([...partner.values()]).catch(() => {});
  places.clear();
  for (const t of teams) places.set(t.id, { dm: t.kind === 'dm', name: t.name, partner: t.kind === 'dm' ? (partner.get(t.id) ?? null) : null });
  for (const c of (chans ?? []) as { id: string; name: string }[]) channelNames.set(c.id, c.name);
}

async function loadBlocked() {
  const { data } = await supabase.from('user_blocks').select('blocked');
  blocked = new Set(((data ?? []) as { blocked: string }[]).map((b) => b.blocked));
}

/** Everything unread, counted fresh: at start, when the window comes back, and every few minutes. Counting never alerts. */
async function recount(): Promise<void> {
  await Promise.all([loadPlaces(), loadBlocked().catch(() => {})]);
  const ids = [...places.keys()];
  if (!ids.length) {
    unread.clear();
    return changed();
  }
  const from = new Date(Math.max(Date.parse(since()), Date.now() - 30 * 864e5)).toISOString();
  const { data, error } = await supabase
    .from('team_messages')
    .select('id, team_id, channel_id, author, agent, body, note, card, reply_to, created_at, pinned_at')
    .in('team_id', ids)
    .gt('created_at', from)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw error;
  const rows = ((data ?? []) as Message[]).reverse();
  for (const m of rows) if (m.author === me) mine.add(m.id);
  // A reply to something of yours from before this window still counts as a reply to you.
  const parents = [...new Set(rows.map((m) => m.reply_to).filter((p): p is string => !!p && !rows.some((r) => r.id === p)))].slice(0, 200);
  if (parents.length) {
    const { data: ps } = await supabase.from('team_messages').select('id, author').in('id', parents);
    for (const p of (ps ?? []) as { id: string; author: string | null }[]) if (p.author === me) mine.add(p.id);
  }
  await profilesById(rows.map((m) => m.author ?? '')).catch(() => {});
  const next = new Map<string, Item[]>();
  for (const m of rows) {
    const place = places.get(m.team_id);
    if (!place) continue;
    const key = chatKey(m.team_id, m.channel_id ?? null, place.dm);
    remember(key, m);
    if (m.author === me || (m.author && blocked.has(m.author))) continue;
    if (m.created_at <= seenAt(key)) continue;
    const { kind } = kindOf(m, key, place);
    next.set(key, [...(next.get(key) ?? []), { id: m.id, at: m.created_at, personal: PERSONAL[kind] }]);
  }
  unread.clear();
  for (const [k, v] of next) unread.set(k, v);
  changed();
}

/* ---------- A new message arrives ---------- */

async function arrive(m: Message): Promise<void> {
  if (!places.has(m.team_id)) await loadPlaces().catch(() => {});
  const place = places.get(m.team_id);
  if (!place) return;
  if (m.channel_id && !channelNames.has(m.channel_id)) await loadPlaces().catch(() => {});
  const key = chatKey(m.team_id, m.channel_id ?? null, place.dm);
  const { kind, task } = kindOf(m, key, place);
  remember(key, m);
  if (m.author === me) return;
  if (m.author && blocked.has(m.author)) return;
  if (m.author) await profilesById([m.author]).catch(() => {});

  // Reading it right now: it's seen as it lands, and nothing pops up.
  if (looking === key && inFront()) return;

  const items = unread.get(key) ?? [];
  if (!items.some((i) => i.id === m.id)) unread.set(key, [...items, { id: m.id, at: m.created_at, personal: PERSONAL[kind] }]);
  changed();

  if (!wanted(kind, key)) return;
  deliver(build(m, key, place, kind, task));
}

/** Your settings and the chat's bell together. */
function wanted(kind: Kind, key: string): boolean {
  const level = levelFor(key);
  if (level === 'none') return false;
  switch (kind) {
    case 'task':
      return prefs.tasks;
    case 'mention':
    case 'reply':
      return prefs.mentions;
    case 'agent':
      return prefs.agents;
    case 'dm':
      return prefs.dms;
    case 'channel':
      return prefs.teams && level === 'all';
  }
}

function whereOf(teamId: string, channelId: string | null, place: Place): string {
  if (place.dm) return displayName(personById(place.partner));
  return `${place.name} · #${channelId ? (channelNames.get(channelId) ?? 'channel') : 'general'}`;
}

/** What a message says, as one line. */
function textOf(m: Message): string {
  if (m.card?.type === 'task') return `Task: ${m.card.title}`;
  const t = plainLine(m.body ?? '');
  if (t) return t;
  const files = attachmentLine(m.attachments);
  if (files) return files;
  if (m.note) return `Shared a note: ${m.note.title || 'Untitled'}`;
  if (m.card?.type === 'event') return `Shared an event: ${m.card.title}`;
  if (m.card?.type === 'tasks') return `Tasks for ${displayName(personById(m.card.for)).replace('Someone', 'a teammate')}`;
  return 'Sent a message';
}

function build(m: Message, key: string, place: Place, kind: Kind, task: string | null): Alert {
  const from = m.agent ? agentName(m.agent) : displayName(personById(m.author));
  const where = whereOf(m.team_id, m.channel_id ?? null, place);
  const text = prefs.preview ? textOf(m) : '';
  let title: string;
  let body: string;
  switch (kind) {
    case 'task': {
      const due = m.card?.type === 'task' && m.card.due ? dueLabel(m.card.due) : null;
      title = m.card?.type === 'task' ? `${from} gave you a task` : 'A task for you';
      body = prefs.preview ? `${task}${due ? ` · Due ${due.text}` : ''}\n${from} in ${where}` : `From ${from} in ${where}`;
      break;
    }
    case 'mention':
      title = `${from} mentioned you`;
      body = text ? `${where}: ${text}` : where;
      break;
    case 'reply':
      title = `${from} replied to you`;
      body = text ? `${where}: ${text}` : where;
      break;
    case 'agent':
      title = `${from} answered you`;
      body = text ? `${where}: ${text}` : where;
      break;
    case 'dm':
      title = from === where ? from : `${from} · ${where}`;
      body = text || 'New message';
      break;
    default:
      title = where;
      body = text ? `${from}: ${text}` : `New message from ${from}`;
  }
  return { key, id: m.id, kind, title, body, text: kind === 'task' ? (prefs.preview ? (task ?? '') : '') : text, from, agent: !!m.agent, where, teamId: m.team_id, channelId: m.channel_id ?? null, dm: place.dm, count: 1, at: Date.now() };
}

/* ---------- Showing it ---------- */

/** The last alert for each chat, so a burst counts up instead of stacking. */
const bursts = new Map<string, { at: number; count: number }>();
/** Held while you're in a meeting, for one summary after. */
let held: Alert[] = [];
let lastSound = 0;

export const paused = () => prefs.pauseUntil > Date.now();

function deliver(a: Alert) {
  if (paused()) return;
  if (prefs.meetings && notetakerState().phase === 'recording') {
    held.push(a);
    return;
  }
  const b = bursts.get(a.key);
  const count = b && Date.now() - b.at < 120_000 ? b.count + 1 : 1;
  bursts.set(a.key, { at: Date.now(), count });
  // A burst keeps the newest message's own title; how many more there are goes at the end.
  const more = count > 1 ? ` (+${count - 1} more)` : '';
  const shown = { ...a, count, body: `${a.body}${more}` };
  const personal = PERSONAL[a.kind];
  const sound = prefs.sound && personal && Date.now() - lastSound > 2500;
  if (sound) lastSound = Date.now();
  if (inFront()) {
    pushToast(shown);
    if (sound) chime();
  } else {
    window.tentey.alerts?.show({ tag: a.key, title: shown.title, body: shown.body, go: a.go ?? goFor(a), sound, attention: personal });
  }
}

/** Where clicking an alert takes you: the exact chat. */
export const goFor = (a: { teamId: string; channelId: string | null; dm: boolean }) => `chat:${a.teamId}:${a.channelId ?? ''}:${a.dm ? 'dm' : 'team'}`;

/** The meeting ended: one alert for everything that waited. */
function flushHeld() {
  const list = held;
  held = [];
  if (!list.length || paused()) return;
  const n = (k: Kind[]) => list.filter((a) => k.includes(a.kind)).length;
  const parts: string[] = [];
  const add = (count: number, one: string, many: string) => count && parts.push(`${count} ${count === 1 ? one : many}`);
  add(n(['task']), 'task for you', 'tasks for you');
  add(n(['mention', 'reply']), 'mention', 'mentions');
  add(n(['dm']), 'direct message', 'direct messages');
  add(n(['agent']), 'agent answer', 'agent answers');
  add(n(['channel']), 'team message', 'team messages');
  const spots = [...new Set(list.map((a) => (a.dm ? a.from : a.where.split(' · ')[0]!)))];
  const body = `${parts.join(', ')}${spots.length ? ` in ${spots.slice(0, 3).join(', ')}${spots.length > 3 ? ` and ${spots.length - 3} more` : ''}` : ''}.`;
  const one = new Set(list.map((a) => a.key)).size === 1 ? list[list.length - 1]! : null;
  const summary: Alert = {
    ...(one ?? list[list.length - 1]!),
    key: one?.key ?? 'meeting',
    title: 'While you were in your meeting',
    body: body.replace(/^./, (c) => c.toUpperCase()),
    text: body.replace(/^./, (c) => c.toUpperCase()),
    count: list.length,
    at: Date.now(),
    go: one ? goFor(one) : 'chats',
  };
  const personal = list.some((a) => PERSONAL[a.kind]);
  if (inFront()) pushToast(summary);
  else window.tentey.alerts?.show({ tag: summary.key, title: summary.title, body: summary.body, go: summary.go!, sound: prefs.sound && personal, attention: personal });
}

/** A soft two-note chime for things that are for you, while Tentey is in front (the system plays its own otherwise). */
let audio: AudioContext | null = null;
function chime() {
  try {
    audio ??= new AudioContext();
    const t = audio.currentTime;
    for (const [i, f] of [880, 1318.5].entries()) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * 0.09);
      g.gain.linearRampToValueAtTime(0.06, t + i * 0.09 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.32);
      o.connect(g).connect(audio.destination);
      o.start(t + i * 0.09);
      o.stop(t + i * 0.09 + 0.34);
    }
  } catch {
    /* no sound device: the card still shows */
  }
}

/* ---------- Cards in the corner ---------- */

let toasts: Alert[] = [];
const toastListeners = new Set<() => void>();
const toastsChanged = () => toastListeners.forEach((l) => l());
function pushToast(a: Alert) {
  toasts = [...toasts.filter((t) => t.key !== a.key), a].slice(-3);
  toastsChanged();
}
function dropToast(key: string) {
  if (!toasts.some((t) => t.key === key)) return;
  toasts = toasts.filter((t) => t.key !== key);
  toastsChanged();
}
export const dismissToast = dropToast;
export const useToasts = () =>
  useSyncExternalStore(
    (l) => {
      toastListeners.add(l);
      return () => toastListeners.delete(l);
    },
    () => toasts,
  );

/** For the Notifications test in Account: a real card or notification, as a message would bring. */
export function tryAlert() {
  const a: Alert = { key: 'test', id: 'test', kind: 'mention', title: 'Alex mentioned you', body: 'Sales · #general: Can you look at the deck before 3?', text: 'Can you look at the deck before 3?', from: 'Alex', agent: false, where: 'Sales · #general', teamId: '', channelId: null, dm: false, count: 1, at: Date.now(), go: 'account' };
  setTimeout(() => {
    if (inFront()) {
      pushToast(a);
      if (prefs.sound) chime();
    } else window.tentey.alerts?.show({ tag: 'test', title: a.title, body: a.body, go: 'account', sound: prefs.sound, attention: true });
  }, 50);
}

/* ---------- The taskbar ---------- */

let badgeTimer: ReturnType<typeof setTimeout> | undefined;
let lastBadge = '';
function queueBadge() {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => {
    const { personal, unread: any } = me ? totals() : { personal: 0, unread: false };
    const sig = `${personal}:${any}`;
    if (sig === lastBadge) return;
    lastBadge = sig;
    window.tentey.alerts?.badge(personal, personal ? badgeImage(personal) : any ? badgeImage(0) : null);
  }, 120);
}
/** The taskbar's overlay: a black disc with the count, or a small dot when only team chat is unread. */
function badgeImage(n: number): string | null {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#111110';
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(16, 16, n ? 15 : 9, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  if (n) {
    const label = n > 99 ? '99+' : String(n);
    g.fillStyle = '#ffffff';
    g.font = `700 ${label.length > 2 ? 12 : label.length > 1 ? 16 : 19}px Geist, "Segoe UI", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, 16, 17);
  }
  return c.toDataURL('image/png');
}

/* ---------- Starting and stopping ---------- */

let channel: RealtimeChannel | null = null;

/** Starts the pipeline for whoever is signed in. Returns a function that stops it. */
export function startInbox(userId: string, handle: string, name: string): () => void {
  me = userId;
  username = handle.toLowerCase();
  first = name.trim().split(/\s+/)[0] ?? '';
  let live = true;
  let last = 0;
  const fresh = () => {
    if (!live) return;
    last = Date.now();
    void recount().catch(() => {});
  };
  fresh();
  channel = supabase
    .channel(`inbox:${userId}:${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_messages' }, (p) => void arrive(p.new as Message))
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'team_messages' }, (p) => {
      const id = (p.old as { id?: string }).id;
      for (const [k, items] of unread) if (items.some((i) => i.id === id)) unread.set(k, items.filter((i) => i.id !== id));
      changed();
    })
    .subscribe((status) => {
      // Back after a dropped connection (sleep, Wi-Fi): count again, since messages may have come meanwhile.
      if (status === 'SUBSCRIBED' && Date.now() - last > 5000) fresh();
    });
  const onFocus = () => Date.now() - last > 30_000 && fresh();
  const onTeams = () => fresh();
  window.addEventListener('focus', onFocus);
  window.addEventListener('tentey:teams', onTeams);
  const every = setInterval(fresh, 5 * 60_000);
  // Paused until a time: the bell icon and Account update when it runs out.
  const tick = setInterval(() => prefs.pauseUntil && !paused() && setAlertPrefs({ pauseUntil: 0 }), 30_000);
  let phase = notetakerState().phase;
  const offNotes = onNotetaker(() => {
    const now = notetakerState().phase;
    if (phase === 'recording' && now !== 'recording') flushHeld();
    phase = now;
  });
  const test = (window as { __tenteyTest?: Record<string, unknown> }).__tenteyTest;
  if (test) test.inbox = { arrive, recount, totals, countOf, teamCount, pushToast };
  return () => {
    live = false;
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('tentey:teams', onTeams);
    clearInterval(every);
    clearInterval(tick);
    offNotes();
    if (channel) void supabase.removeChannel(channel);
    channel = null;
    me = '';
    unread.clear();
    recent.clear();
    mine.clear();
    places.clear();
    held = [];
    toasts = [];
    toastsChanged();
    changed();
  };
}
