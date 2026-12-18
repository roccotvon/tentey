/**
 * Chats: the same direct messages as the phone. A DM is a two-person team (`teams.kind = 'dm'`);
 * its messages are `team_messages` with no channel, and agents reply through the server, which
 * adds their messages itself. Who has read what is kept on this computer, as on the phone.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';

import { noPhotoColumn, profileCols } from '@/lib/account';
import { type Attachment, attachmentLine, removeFiles } from '@/lib/chatFiles';
import { supabase } from '@/lib/supabase';

/** `photo` is their picture (a small JPEG data URI), or null for initials. */
export type Person = { id: string; username: string; name: string | null; photo?: string | null };
export type SharedNote = { id?: string; title?: string; summary?: string; kind?: string; startedAt?: string; doc?: string; docKind?: 'page' | 'sheet' };
export type EventCard = { type: 'event'; title: string; start: string; end?: string; location?: string };
/** Tasks an agent handed one person with their briefing, for them to accept into their to-dos. */
export type TasksCard = { type: 'tasks'; for: string; title: string; items: { title: string; due?: string }[] };
export type Message = {
  id: string;
  team_id: string;
  author: string | null;
  agent: string | null;
  body: string;
  note: SharedNote | null;
  created_at: string;
  pinned_at: string | null;
  reply_to: string | null;
  channel_id: string | null;
  /** An event, an agent's task list for someone, or a task (see lib/tasks). */
  card: EventCard | TasksCard | { type: 'task'; title: string; assignee: string | null; due: string | null } | null;
  /** Photos and PDFs sent with it. Missing before the attachments upgrade. */
  attachments?: Attachment[] | null;
};
export type Reaction = { id: string; message_id: string; user_id: string | null; agent: string | null; emoji: string };
export type Last = { body: string; noteTitle: string | null; at: string; author: string | null; agent: string | null; files?: Attachment[] | null };
export type Dm = { id: string; createdAt: string; partner: Person | null; last: Last | null };

/** The agents every chat has (the phone's gallery), by @name. */
export const AGENTS: Record<string, string> = {
  tentey: 'Tentey',
  recap: 'Recap',
  draft: 'Draft',
  brief: 'Brief',
  decisions: 'Decisions',
  planner: 'Planner',
  standup: 'Standup',
  tasks: 'Tasks',
};
/** A team's own agents (its skills), by @name, so their replies and mentions read right. */
const teamAgents: Record<string, string> = {};
export function nameAgents(list: { slug: string; name: string }[]) {
  for (const a of list) teamAgents[a.slug] = a.name;
}
export const agentName = (slug: string | null) =>
  slug ? (teamAgents[slug] ?? AGENTS[slug] ?? slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())) : '';

/** Which agent a message calls by typing @name, if any: a built-in or one of `extra` (the team's own). "@recap.joe" is a username, not @recap. */
export function calledAgent(body: string, extra: string[] = []): string | null {
  for (const m of body.toLowerCase().matchAll(/(?:^|\s)@([a-z0-9-]{1,32})(?=$|[\s,!?;:)]|\.(?:\s|$))/g)) {
    if (AGENTS[m[1]!] || extra.includes(m[1]!)) return m[1]!;
  }
  return null;
}

/* ---------- People ---------- */

const people = new Map<string, Person>();
export const personById = (id: string | null) => (id ? (people.get(id) ?? null) : null);
/** Puts someone in the people seen so far: your own new picture, say, so chats show it at once. */
export const knowPerson = (p: Person) => void people.set(p.id, p);
export const displayName = (p: Person | null) => p?.name?.trim() || (p?.username ? `@${p.username}` : 'Someone');

export async function profilesById(ids: string[]): Promise<void> {
  const missing = [...new Set(ids.filter((id) => id && !people.has(id)))];
  if (!missing.length) return;
  const query = () => supabase.from('profiles').select(profileCols()).in('id', missing);
  let { data, error } = await query();
  if (noPhotoColumn(error)) ({ data } = await query());
  for (const p of (data ?? []) as unknown as Person[]) people.set(p.id, p);
}

/** People on Tentey by the start of their @username (two letters at least), never you. */
export async function findPeople(query: string, me: string): Promise<Person[]> {
  const q = query.trim().toLowerCase().replace(/^@/, '').replace(/[%_]/g, '');
  if (q.length < 2) return [];
  const search = () => supabase.from('profiles').select(profileCols()).ilike('username', `${q}%`).limit(8);
  let { data, error } = await search();
  if (noPhotoColumn(error)) ({ data, error } = await search());
  if (error) throw error;
  const found = ((data ?? []) as unknown as Person[]).filter((p) => p.id !== me);
  for (const p of found) people.set(p.id, p);
  return found;
}

/** Opens your chat with someone, making it the first time. Returns its id. */
export async function startDm(other: Person): Promise<string> {
  const { data, error } = await supabase.rpc('start_dm', { other: other.id });
  if (error?.code === 'PGRST202') throw new Error('Direct messages aren’t switched on yet.');
  if (error || !data) {
    const why = error?.message ?? '';
    if (/yourself/i.test(why)) throw new Error('Pick someone else to message.');
    if (/block/i.test(why)) throw new Error('You can’t message them.');
    if (/profile|not found|no such/i.test(why)) throw new Error('No one has that username.');
    throw new Error('Couldn’t open the chat.');
  }
  people.set(other.id, other);
  return data as string;
}

/* ---------- The list ---------- */

type TeamRow = { id: string; kind?: string; created_at: string };

export async function loadDms(me: string): Promise<Dm[]> {
  const { data, error } = await supabase.from('team_members').select('role, teams ( * )').eq('user_id', me);
  if (error) throw error;
  const teams = ((data ?? []) as unknown as { teams: TeamRow | TeamRow[] | null }[])
    .map((r) => (Array.isArray(r.teams) ? r.teams[0] : r.teams))
    .filter((t): t is TeamRow => !!t && t.kind === 'dm');
  if (!teams.length) return [];
  const ids = teams.map((t) => t.id);
  const [{ data: members }, last] = await Promise.all([supabase.from('team_members').select('team_id, user_id').in('team_id', ids), latest(ids)]);
  const partnerOf = new Map<string, string>();
  for (const m of (members ?? []) as { team_id: string; user_id: string }[]) if (m.user_id !== me) partnerOf.set(m.team_id, m.user_id);
  await profilesById([...partnerOf.values()]);
  return teams
    .map((t) => ({ id: t.id, createdAt: t.created_at, partner: personById(partnerOf.get(t.id) ?? null), last: last.get(t.id) ?? null }))
    .sort((a, b) => (b.last?.at ?? b.createdAt).localeCompare(a.last?.at ?? a.createdAt));
}

/** Each chat's newest message (not counting replies). */
async function latest(ids: string[]): Promise<Map<string, Last>> {
  const out = new Map<string, Last>();
  const { data, error } = await supabase.rpc('latest_messages', { ids });
  if (!error && Array.isArray(data)) {
    for (const r of data as { team_id: string; body: string; note_title: string | null; created_at: string; author: string | null; agent: string | null; attachments?: Attachment[] | null }[])
      out.set(r.team_id, { body: r.body ?? '', noteTitle: r.note_title, at: r.created_at, author: r.author, agent: r.agent, files: r.attachments ?? null });
    return out;
  }
  const { data: rows } = await supabase
    .from('team_messages')
    .select('*')
    .in('team_id', ids)
    .order('created_at', { ascending: false })
    .limit(300);
  for (const r of (rows ?? []) as (Message & { note: SharedNote | null })[]) {
    if (r.reply_to || out.has(r.team_id)) continue;
    out.set(r.team_id, { body: r.body ?? '', noteTitle: r.note?.title ?? null, at: r.created_at, author: r.author, agent: r.agent, files: r.attachments ?? null });
  }
  return out;
}

/** Markdown-ish text as one plain line, for previews. */
export const plainLine = (s: string) =>
  s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*[-•*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

export function preview(dm: Dm, me: string): string {
  const l = dm.last;
  if (!l) return 'Say hi';
  if (l.noteTitle && !l.body.trim()) return `Shared “${l.noteTitle}”`;
  const text = plainLine(l.body) || attachmentLine(l.files);
  if (l.agent) return `${agentName(l.agent)}: ${text}`;
  return l.author === me ? `You: ${text}` : text;
}

/* ---------- A conversation ---------- */

/** A chat's messages: a direct message, or one channel of a team (null is General). */
export async function loadMessages(teamId: string, channelId: string | null = null): Promise<Message[]> {
  const base = supabase.from('team_messages').select('*').eq('team_id', teamId);
  const { data, error } = await (channelId ? base.eq('channel_id', channelId) : base.is('channel_id', null))
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) throw error;
  const rows = ((data ?? []) as Message[]).reverse();
  await profilesById(rows.map((m) => m.author ?? ''));
  return rows;
}

/** People you've blocked and messages you reported: hidden from you, as on the phone. */
export async function hidden(): Promise<{ people: Set<string>; messages: Set<string> }> {
  const [{ data: b }, { data: r }] = await Promise.all([
    supabase.from('user_blocks').select('blocked'),
    supabase.from('content_reports').select('message_id').not('message_id', 'is', null),
  ]);
  return {
    people: new Set(((b ?? []) as { blocked: string }[]).map((x) => x.blocked)),
    messages: new Set(((r ?? []) as { message_id: string }[]).map((x) => x.message_id)),
  };
}

const token = () => supabase.auth.getSession().then((r) => r.data.session?.access_token ?? '');

/** Sends a message (with any photos and PDFs already uploaded), then lets the others' phones know. Returns the message as saved. */
export async function send(teamId: string, body: string, replyTo: string | null = null, channelId: string | null = null, files: Attachment[] = []): Promise<Message> {
  // A reply takes its parent's channel (the database sets it); a new message goes where you're looking.
  const row = { team_id: teamId, body: body.trim(), reply_to: replyTo, ...(channelId && !replyTo ? { channel_id: channelId } : {}), ...(files.length ? { attachments: files } : {}) };
  const { data, error } = await supabase.from('team_messages').insert(row).select('*').single();
  if (error || !data) {
    // The files went up but the message didn't: take them back down.
    if (files.length) void removeFiles(files).catch(() => {});
    if (files.length && /attachments/i.test(error?.message ?? '')) throw new Error('Photos and PDFs aren’t switched on for chats yet.');
    throw new Error('Couldn’t send');
  }
  const m = data as Message;
  void token().then((t) => window.tentey.chat?.notify({ teamId, messageId: m.id }, t));
  return m;
}

/** Asks an agent to answer a message you just sent. Its reply arrives as a new message. */
export async function callAgent(teamId: string, messageId: string, agent: string) {
  return window.tentey.chat.agent({ teamId, messageId, agent, client: 'desktop', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, await token());
}

/** Deletes your message for everyone, and the photos and PDFs it carried. */
export async function removeMessage(id: string, files?: Attachment[] | null) {
  const { error } = await supabase.from('team_messages').delete().eq('id', id);
  if (error) throw error;
  if (files?.length) void removeFiles(files).catch(() => {});
}

export async function loadReactions(teamId: string): Promise<Reaction[]> {
  const { data } = await supabase.from('team_reactions').select('id, message_id, user_id, agent, emoji').eq('team_id', teamId).order('created_at', { ascending: false }).limit(2000);
  return (data ?? []) as Reaction[];
}
export async function addReaction(messageId: string, emoji: string) {
  const { error } = await supabase.from('team_reactions').insert({ message_id: messageId, emoji });
  if (error && error.code !== '23505') throw error;
}
export async function removeReaction(messageId: string, me: string, emoji: string) {
  const { error } = await supabase.from('team_reactions').delete().match({ message_id: messageId, user_id: me, emoji });
  if (error) throw error;
}

/** Live changes to one conversation: new, pinned and deleted messages, and reactions. */
export function watchChat(
  teamId: string,
  on: { insert: (m: Message) => void; update: (m: Message) => void; remove: (id: string) => void; reactions: () => void },
  channelId: string | null = null,
): () => void {
  const tag = Math.random().toString(36).slice(2);
  const ch: RealtimeChannel = supabase
    .channel(`team:${teamId}:c:${channelId ?? 'general'}:${tag}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_messages', filter: `team_id=eq.${teamId}` }, (p) => {
      const m = p.new as Message;
      if ((m.channel_id ?? null) !== channelId) return;
      void profilesById([m.author ?? '']).then(() => on.insert(m));
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_messages', filter: `team_id=eq.${teamId}` }, (p) => on.update(p.new as Message))
    // Deletes carry only the id (the table keeps no full old row), so they can't be filtered by chat.
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'team_messages' }, (p) => on.remove((p.old as { id: string }).id))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'team_reactions', filter: `team_id=eq.${teamId}` }, () => on.reactions())
    .subscribe();
  return () => void supabase.removeChannel(ch);
}

/** Any new message in any of your chats (the database only sends you your own). */
export function watchList(me: string, onChange: () => void): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  const ch = supabase
    .channel(`chats:${me}:${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_messages' }, () => {
      clearTimeout(t);
      t = setTimeout(onChange, 400);
    })
    .subscribe();
  return () => {
    clearTimeout(t);
    void supabase.removeChannel(ch);
  };
}

/** "2:14 PM" today, "Tue" this week, "Dec 3" before. */
export function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (now.getTime() - d.getTime() < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
export const clockTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Every new message in your chats as it arrives (the server only sends you chats you're in). */
export function watchIncoming(onMessage: (m: Message) => void): () => void {
  const ch = supabase
    .channel(`incoming:${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_messages' }, (p) => onMessage(p.new as Message))
    .subscribe();
  return () => {
    void supabase.removeChannel(ch);
  };
}
