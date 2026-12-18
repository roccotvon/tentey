/**
 * Teams: the same teams as the phone (`teams` rows that aren't direct messages). The desktop shows
 * them in the sidebar, as tentey.com draws it, and opens each one's General chat in Chats. Making a
 * team, its invite link and joining by link use the phone's tables and database functions.
 */
import { useEffect, useState } from 'react';

import { removeFiles, type Attachment } from '@/lib/chatFiles';
import { profilesById, personById, displayName } from '@/lib/chats';
import { supabase } from '@/lib/supabase';

/** `photo` is the team picture the phone keeps on the team (a small JPEG data URI); `owners` can change it. */
export type Team = { id: string; name: string; createdAt: string; role: 'owner' | 'member'; members: string[]; owners: string[]; photo: string | null };

const SITE = 'https://tentey.com';
export const inviteUrl = (code: string) => `${SITE}/join/${code}`;

async function me(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error('Sign in first.');
  return id;
}

function fail(error: { message?: string } | null | undefined, fallback: string): never {
  if (/network|fetch/i.test(error?.message ?? '')) throw new Error('Can’t reach Tentey. Check your connection.');
  throw new Error(fallback);
}

type TeamRow = { id: string; name: string; kind?: string; created_at: string; photo?: string | null };
type Row = { role: 'owner' | 'member'; accepted?: boolean; teams: TeamRow | null | TeamRow[] };

/** Your teams, oldest first (the order you joined them), each with who's in it. Invites you haven't accepted stay out. */
export async function loadTeams(): Promise<Team[]> {
  const id = await me();
  const ask = (cols: string) => supabase.from('team_members').select(cols).eq('user_id', id);
  let { data, error } = await ask('role, accepted, teams ( * )');
  // `accepted` arrived with message requests; a database without it still lists teams.
  if (error && /accepted/i.test(error.message ?? '')) ({ data, error } = await ask('role, teams ( * )'));
  if (error) fail(error, 'Couldn’t load your teams.');
  const teams = ((data ?? []) as unknown as Row[])
    .filter((r) => r.accepted !== false)
    .map((r) => ({ role: r.role, t: Array.isArray(r.teams) ? r.teams[0] : r.teams }))
    .filter((r): r is { role: Row['role']; t: NonNullable<Exclude<Row['teams'], unknown[]>> } => !!r.t && r.t.kind !== 'dm');
  if (!teams.length) return [];
  const { data: rows } = await supabase.from('team_members').select('team_id, user_id, role').in('team_id', teams.map((r) => r.t.id));
  const members = new Map<string, string[]>();
  const owners = new Map<string, string[]>();
  for (const m of (rows ?? []) as { team_id: string; user_id: string; role?: string }[]) {
    members.set(m.team_id, [...(members.get(m.team_id) ?? []), m.user_id]);
    if (m.role === 'owner') owners.set(m.team_id, [...(owners.get(m.team_id) ?? []), m.user_id]);
  }
  await profilesById([...new Set([...members.values()].flat())]);
  return teams
    .map(({ role, t }) => ({ id: t.id, name: t.name, createdAt: t.created_at, role, members: members.get(t.id) ?? [id], owners: owners.get(t.id) ?? [], photo: t.photo ?? null }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** "Maya, Jon, Priya and you", or "Just you" in a team no one has joined yet. */
export function whoIsIn(team: Team, userId: string): string {
  const others = team.members.filter((m) => m !== userId).map((m) => displayName(personById(m)).replace(/^@/, '').split(/\s+/)[0]!);
  if (!others.length) return 'Just you so far';
  if (others.length > 3) return `${others.slice(0, 3).join(', ')} and ${others.length - 3} more`;
  return `${others.join(', ')} and you`;
}

/** Makes a team (the database adds you as its owner) and tells the sidebar. */
export async function createTeam(name: string): Promise<string> {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!clean) throw new Error('Give the team a name.');
  const { data, error } = await supabase.from('teams').insert({ name: clean }).select('id').single();
  if (error || !data) return fail(error, 'Couldn’t make the team.');
  changed();
  return (data as { id: string }).id;
}

/** The team's invite link, made the first time anyone asks. Anyone in the team can share it. */
export async function teamInviteLink(teamId: string): Promise<string> {
  const { data, error } = await supabase.rpc('team_invite_code', { t: teamId });
  if (error || !data) return fail(error, 'Couldn’t make an invite link.');
  return inviteUrl(data as string);
}

/** Accepts a whole invite link (tentey.com/join/abc123) or just the code. */
export function inviteCode(input: string): string {
  const text = input.trim();
  const hit = text.match(/\/join\/([^/?#\s]+)/i);
  return (hit ? hit[1]! : text).trim();
}

export async function invitePreview(code: string): Promise<{ id: string; name: string; members: number } | null> {
  const { data, error } = await supabase.rpc('team_invite_preview', { code });
  if (error) fail(error, 'Couldn’t open that invite.');
  return ((data ?? []) as { id: string; name: string; members: number }[])[0] ?? null;
}

export async function joinTeam(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('join_team', { code });
  if (error || !data) return fail(error, /no longer valid/i.test(error?.message ?? '') ? 'That invite link no longer works. Ask for a new one.' : 'Couldn’t join the team.');
  changed();
  return data as string;
}

/* ---------- One list for the whole app ---------- */

const EVENT = 'tentey:teams';
const changed = () => window.dispatchEvent(new Event(EVENT));
let cache: Team[] | null = null;

/** Your teams, kept fresh: loads once, again after you make or join one, and when the window comes back. */
export function useTeams(): { teams: Team[] | null; refresh: () => void } {
  const [teams, setTeams] = useState<Team[] | null>(cache);
  useEffect(() => {
    let live = true;
    const load = () =>
      void loadTeams()
        .then((t) => {
          cache = t;
          if (live) setTeams(t);
        })
        .catch(() => live && setTeams((t) => t ?? []));
    load();
    window.addEventListener(EVENT, load);
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener(EVENT, load);
      window.removeEventListener('focus', load);
    };
  }, []);
  return { teams, refresh: changed };
}

/* ---------- Channels ---------- */

/** A channel inside a team, like #design. General isn't a row: its id is null. */
export type Channel = { id: string; team_id: string; name: string; created_by: string | null; created_at: string };

/** "#Design team" as people type it, in the form it's kept in: "design-team" (the phone's rule). */
export function cleanChannelName(s: string): string {
  return s
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function channelNameProblem(name: string, existing: Channel[]): string | null {
  if (!name) return 'Use letters or numbers.';
  if (name === 'general') return 'Every team already has #general.';
  if (existing.some((c) => c.name.toLowerCase() === name)) return `There’s already a #${name}.`;
  return null;
}

export async function loadChannels(teamId: string): Promise<Channel[]> {
  const { data, error } = await supabase.from('team_channels').select('id, team_id, name, created_by, created_at').eq('team_id', teamId).order('created_at');
  if (error) fail(error, 'Couldn’t load the channels.');
  return (data ?? []) as Channel[];
}

export async function createChannel(teamId: string, raw: string, existing: Channel[]): Promise<Channel> {
  const name = cleanChannelName(raw);
  const problem = channelNameProblem(name, existing);
  if (problem) throw new Error(problem);
  const { data, error } = await supabase.from('team_channels').insert({ team_id: teamId, name }).select('id, team_id, name, created_by, created_at').single();
  if (error?.code === '23505') throw new Error(`There’s already a #${name}.`);
  if (error || !data) return fail(error, 'Couldn’t make the channel.');
  return data as Channel;
}

/** A team's channels, live: ones made, renamed or deleted on any device show up here. `add` shows one you just made at once. */
export function useChannels(teamId: string | null): { channels: Channel[]; add: (c: Channel) => void } {
  const [list, setList] = useState<Channel[]>([]);
  useEffect(() => {
    if (!teamId) return setList([]);
    let live = true;
    const load = () => void loadChannels(teamId).then((c) => live && setList(c)).catch(() => {});
    load();
    const ch = supabase
      .channel(`channels:${teamId}:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_channels', filter: `team_id=eq.${teamId}` }, load)
      .subscribe();
    return () => {
      live = false;
      void supabase.removeChannel(ch);
    };
  }, [teamId]);
  const add = (c: Channel) => setList((l) => (l.some((x) => x.id === c.id) ? l : [...l, c]));
  return { channels: list, add };
}

/** The channel you last had open in each team, kept on this computer as on the phone. */
const LAST = 'tentey.lastChannel';
export function lastChannel(teamId: string): string | null {
  try {
    return (JSON.parse(localStorage.getItem(LAST) ?? '{}') as Record<string, string | null>)[teamId] ?? null;
  } catch {
    return null;
  }
}
export function rememberChannel(teamId: string, channelId: string | null) {
  try {
    const all = JSON.parse(localStorage.getItem(LAST) ?? '{}') as Record<string, string | null>;
    localStorage.setItem(LAST, JSON.stringify({ ...all, [teamId]: channelId }));
  } catch {
    /* a full or blocked store just forgets */
  }
}

/* ---------- Agents (the phone calls them skills) ---------- */

export type Agent = { slug: string; name: string; description: string; custom: boolean };

/** Every team has these (the server's gallery). A team's own agent with a gallery name replaces it, except the first three. */
export const GALLERY: Agent[] = [
  { slug: 'tentey', name: 'Tentey', description: 'Answers questions from the chat and the notes shared in it.', custom: false },
  { slug: 'recap', name: 'Recap', description: 'Catches everyone up on what was decided and who owes what.', custom: false },
  { slug: 'draft', name: 'Draft', description: 'Writes the follow-up email from the notes.', custom: false },
  { slug: 'brief', name: 'Brief', description: 'Preps you for the next meeting in two minutes of reading.', custom: false },
  { slug: 'decisions', name: 'Decisions', description: 'Keeps a running list of what the team decided, and when.', custom: false },
  { slug: 'planner', name: 'Planner', description: 'Finds a time and puts the meeting on the team’s calendar.', custom: false },
  { slug: 'standup', name: 'Standup', description: 'Writes today’s standup from the chat and the notes.', custom: false },
  { slug: 'tasks', name: 'Tasks', description: 'Turns the conversation into a clear list of who does what by when.', custom: false },
];
const CORE = new Set(['tentey', 'recap', 'draft']);

/** "Customer Research" -> "customer-research": the @name people type. */
export const slugFor = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);

type SkillRow = { slug: string; name: string; description: string | null; places: string[] | null };

/** The agents a team can call in chat: the gallery, with the team's own added or swapped in. */
export async function loadAgents(teamId: string): Promise<Agent[]> {
  const { data } = await supabase.from('team_skills').select('slug, name, description, places').eq('team_id', teamId).order('created_at');
  const own = ((data ?? []) as SkillRow[]).filter((r) => !r.places || r.places.includes('chat'));
  const mine = new Map(own.map((r) => [r.slug, r]));
  const out: Agent[] = GALLERY.map((g) => {
    const r = !CORE.has(g.slug) ? mine.get(g.slug) : undefined;
    return r ? { slug: g.slug, name: r.name, description: r.description ?? '', custom: true } : g;
  });
  for (const r of own) if (!GALLERY.some((g) => g.slug === r.slug)) out.push({ slug: r.slug, name: r.name, description: r.description ?? '', custom: true });
  return out;
}

/** Makes an agent for a team. Anyone in the team can call it with @name, on any device. */
export async function createAgent(teamId: string, input: { name: string; description: string; instructions: string }): Promise<Agent> {
  const name = input.name.trim().replace(/\s+/g, ' ').slice(0, 40);
  const slug = slugFor(name);
  if (!name || !slug) throw new Error('Give it a name with letters or numbers.');
  if (CORE.has(slug)) throw new Error(`@${slug} is built in. Pick another name.`);
  const instructions = input.instructions.trim().slice(0, 4000);
  if (!instructions) throw new Error('Say what it should do.');
  const description = input.description.trim().slice(0, 200);
  const { error } = await supabase.from('team_skills').insert({
    team_id: teamId,
    slug,
    name,
    description,
    instructions,
    icon: 'sparkles',
    places: ['chat', 'notes'],
    source: GALLERY.some((g) => g.slug === slug) ? 'gallery' : 'custom',
  });
  if (error?.code === '23505') throw new Error(`This team already has @${slug}.`);
  if (error) fail(error, 'Couldn’t make the agent.');
  return { slug, name, description, custom: true };
}

/* ---------- Sharing into a team ---------- */

export type Snapshot = {
  id: string;
  title: string;
  summary?: string;
  kind?: string;
  startedAt?: number | string;
  endedAt?: number | string;
  people?: string[];
  blocks?: { type: string; text: string; done?: boolean }[];
  /** The live team doc this card opens (newer apps); older apps show the snapshot. */
  doc?: string;
  docKind?: 'page' | 'sheet';
};

/** Posts a note (or a doc, as a note card or as uploaded `files`) and optional words into a team channel, then tells the others' phones. */
export async function shareToTeam(teamId: string, channelId: string | null, note: Snapshot | null, body = '', files: Attachment[] = []): Promise<void> {
  const row = { team_id: teamId, body: body.trim(), reply_to: null, ...(note ? { note } : {}), ...(channelId ? { channel_id: channelId } : {}), ...(files.length ? { attachments: files } : {}) };
  const { data, error } = await supabase.from('team_messages').insert(row).select('id').single();
  if (error || !data) {
    // The PDF went up first: take it back off rather than leave it in the team's folder.
    await removeFiles(files).catch(() => {});
    fail(error, 'Couldn’t share it.');
  }
  const token = (await supabase.auth.getSession()).data.session?.access_token ?? '';
  void window.tentey.chat.notify({ teamId, messageId: (data as { id: string }).id }, token);
}

/* ---------- Team picture ---------- */

/** A picked image as the phone keeps team pictures: a square 256 px JPEG data URI, small enough to live on the team. */
export async function shrinkPhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Pick a picture: a JPEG, PNG or HEIC.');
  const img = await createImageBitmap(file).catch(() => {
    throw new Error('That picture couldn’t be opened. Try a JPEG or PNG.');
  });
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 256, 256);
  g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
  for (const q of [0.72, 0.6, 0.45]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length <= 120000) return url;
  }
  throw new Error('That picture is too detailed to use. Try another.');
}

/** Owners: a new team picture, or null for the letter. Shows on every device. */
export async function setTeamPhoto(teamId: string, photo: string | null): Promise<void> {
  const { error } = await supabase.from('teams').update({ photo }).eq('id', teamId);
  if (error) fail(error, 'Couldn’t change the picture.');
  changed();
}
