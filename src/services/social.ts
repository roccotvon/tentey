import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { noteAsText } from '@/domain/blocks';
import type { Block, Note } from '@/domain/types';
import { track } from '@/lib/analytics';
import { config } from '@/lib/config';
import { storage } from '@/lib/storage';
import type { TaskCard } from '@/lib/tasks';
import { makeToggles } from '@/lib/toggles';
import { useSettings } from '@/state/settings';

import { supabase } from './auth';
import { skillName } from '@/features/skills/skills';

import { removeFiles, type Attachment } from './chatFiles';
import { callAgent, mergeIfSame, notifyReport, notifyTeam } from './cloud';

/**
 * People and Teams. Everyone has an @username; a Team is a group of people who share notes and
 * talk about them. Sharing a note posts a snapshot of it into the team's thread, so teammates read
 * exactly what you sent even if you keep editing yours.
 */

/** `photo` is a small square JPEG data URI (pickPhoto in src/lib/teamPhoto.ts), or null for initials. */
export type Profile = { id: string; username: string; name: string; photo?: string | null };
/** A team, or a direct message (kind 'dm': a two-person team, so chat, agents and push work the same). */
export type Team = { id: string; name: string; photo?: string | null; kind?: 'team' | 'dm'; created_by: string; created_at: string; role: 'owner' | 'member';
  /** Someone else put you in this chat and you haven't accepted yet: a message request. */
  pending?: boolean;
  /** Who sent the request. */
  invitedBy?: string | null;
};
export type SharedNote = Pick<Note, 'id' | 'title' | 'summary' | 'kind' | 'startedAt' | 'people' | 'folder' | 'banner'> & {
  blocks: Block[];
  endedAt?: number;
  /** Written by Tentey from two teammates' recordings of the same meeting. */
  merged?: boolean;
  mergedFrom?: string[];
  /** The live team doc this card opens (newer apps); older apps show the snapshot. */
  doc?: string;
  docKind?: 'page' | 'sheet';
};
export type TeamMessage = {
  id: string;
  team_id: string;
  author: string | null;
  agent: AgentId | null;
  body: string;
  note: SharedNote | null;
  /** An agent's event or briefing tasks for the team, or anyone's task. Missing before the skills upgrade. */
  card?: EventCard | TasksCard | TaskCard | null;
  created_at: string;
  /** Pinned to the top of the chat, and by whom. */
  pinned_at: string | null;
  pinned_by: string | null;
  /** A reply under a pinned or replied-to message. */
  reply_to: string | null;
  /** The channel it was posted in; null is General. A reply is always in its parent's channel. */
  channel_id: string | null;
  /** Photos and PDFs sent with it. Missing before the chat files upgrade. */
  attachments?: Attachment[] | null;
};

/** A channel inside a team, like #design. Every team also has General, which isn't a row (channel id null). */
export type Channel = { id: string; team_id: string; name: string; created_by: string | null; created_at: string };

/** Which part of a team's messages to load: one channel (null is General), or one message and its replies. */
export type ThreadScope = { channel: string | null } | { parent: string };

/** An emoji reaction on a message, from a teammate (user_id) or an agent (agent). */
export type Reaction = { id: string; message_id: string; user_id: string | null; agent: AgentId | null; emoji: string };

/** The quick-pick row on long-press. Any emoji works; these are the ones people reach for. */
export const QUICK_REACTIONS = ['❤️', '👍', '😂', '🔥', '🎉', '👀'] as const;

/** An agent is one of the team's skills (src/features/skills), named by its @name. */
export type AgentId = string;
export const agentName = (id: AgentId, teamId?: string | null) => skillName(id, teamId);

/** A card an agent attaches to its message: an event the team can add to their calendars. */
export type EventCard = { type: 'event'; title: string; start: string; end: string; location?: string };

/** Tasks an agent handed one person (with their briefing), for them to accept into their to-dos. */
export type TasksCard = { type: 'tasks'; for: string; title: string; items: { title: string; due?: string }[] };

/**
 * Posts `body` as your message (in `channelId`, or under `replyTo`) and calls `agent` to answer it.
 * Resolves once the agent has replied; the reply itself arrives through the live feed.
 */
export async function askAgent(
  teamId: string,
  agent: AgentId,
  body: string,
  where: { channelId?: string | null; replyTo?: string; files?: Attachment[] },
  about?: string,
): Promise<void> {
  const messageId = await postMessage(teamId, body, undefined, where.replyTo, where.channelId ?? null, where.files);
  await callAgent(teamId, messageId, { agent, about });
  track('agent_called', { agent });
}

export const USERNAME = /^[a-z0-9_.]{3,20}$/;
export const cleanUsername = (s: string) => s.trim().replace(/^@/, '').toLowerCase();

async function me(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error('Sign in first.');
  return id;
}

/** A dropped connection, said plainly. */
const offline = (e: { message?: string; code?: string }) =>
  /fetch|network/i.test(e.message ?? '') ? { ...e, message: 'You’re offline. Try again when you’re back.' } : e;

const fail = (e: { message?: string; code?: string } | null, fallback: string): never => {
  if (e?.code === '23505') throw new Error('That username is taken.');
  throw new Error(e?.message || fallback);
};

// ---------- profiles ----------

// Profile pictures need the `photo` column (supabase/upgrades/20261224_profile_photos.sql). Until a
// database has it, profiles load and save without pictures instead of failing.
let profilePhotos = true;
const profileCols = () => (profilePhotos ? 'id, username, name, photo' : 'id, username, name');
function noProfilePhotoColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error || !profilePhotos || !/photo/i.test(error.message ?? '')) return false;
  profilePhotos = false;
  return true;
}
/** Puts someone into the people seen so far, so their name and picture show everywhere at once. */
const remember = (p: Profile) => people.setState((s) => ({ byId: { ...s.byId, [p.id]: p } }));

export async function myProfile(): Promise<Profile | null> {
  const id = await me();
  const query = () => supabase.from('profiles').select(profileCols()).eq('id', id).maybeSingle<Profile>();
  let { data, error } = await query();
  if (noProfilePhotoColumn(error)) ({ data, error } = await query());
  if (error) fail(error, 'Couldn’t load your profile.');
  if (data) {
    useSettings.getState().set({ username: data.username });
    remember(data);
  }
  return data;
}

export async function usernameFree(username: string): Promise<boolean> {
  const u = cleanUsername(username);
  if (!USERNAME.test(u)) return false;
  const { data } = await supabase.from('profiles').select('id').eq('username', u).maybeSingle();
  if (!data) return true;
  const { data: s } = await supabase.auth.getSession();
  return data.id === s.session?.user.id;
}

/** Claims (or changes) your @username and display name. */
export async function saveProfile(username: string, name: string): Promise<Profile> {
  const id = await me();
  const u = cleanUsername(username);
  if (!USERNAME.test(u)) throw new Error('3 to 20 letters, numbers, dots or underscores.');
  const save = () => supabase.from('profiles').upsert({ id, username: u, name: name.trim() }).select(profileCols()).single<Profile>();
  let { data, error } = await save();
  if (noProfilePhotoColumn(error)) ({ data, error } = await save());
  if (error || !data) return fail(error, 'Couldn’t save your username.');
  useSettings.getState().set({ username: data.username });
  remember(data);
  track('username_set');
  return data;
}

export async function findPeople(query: string): Promise<Profile[]> {
  const q = cleanUsername(query).replace(/[%_]/g, '');
  if (q.length < 2) return [];
  const search = () => supabase.from('profiles').select(profileCols()).ilike('username', `${q}%`).limit(8).returns<Profile[]>();
  let { data, error } = await search();
  if (noProfilePhotoColumn(error)) ({ data } = await search());
  return data ?? [];
}

/** Your new profile picture (a data URI from pickPhoto), or null to go back to initials. */
export async function setMyPhoto(photo: string | null): Promise<void> {
  const id = await me();
  if (!profilePhotos) throw new Error('Profile pictures aren’t set up on this server yet.');
  const { data, error } = await supabase.from('profiles').update({ photo }).eq('id', id).select('id');
  if (error) {
    if (noProfilePhotoColumn(error)) throw new Error('Profile pictures aren’t set up on this server yet.');
    fail(error, 'Couldn’t change your picture.');
  }
  // No row yet: the profile is made when you choose a username.
  if (!data?.length) throw new Error('Choose a username first.');
  const mine = people.getState().byId[id];
  if (mine) remember({ ...mine, photo });
  track('profile_photo_set', { removed: photo === null });
}

export async function profilesById(ids: string[]): Promise<Record<string, Profile>> {
  const unique = [...new Set(ids)].filter((id) => !people.getState().byId[id]);
  if (unique.length) {
    const query = () => supabase.from('profiles').select(profileCols()).in('id', unique).returns<Profile[]>();
    let { data, error } = await query();
    if (noProfilePhotoColumn(error)) ({ data } = await query());
    people.setState((s) => ({ byId: { ...s.byId, ...Object.fromEntries((data ?? []).map((p) => [p.id, p])) } }));
  }
  return people.getState().byId;
}

/** People seen so far, by id (for author names in threads). */
export const people = create<{ byId: Record<string, Profile> }>()(() => ({ byId: {} }));

// ---------- teams ----------

export const useTeams = create<{ teams: Team[]; loaded: boolean }>()(() => ({ teams: [], loaded: false }));

// Team pictures need the `photo` column (supabase/upgrades/20261215_team_photos.sql). Until a
// database has it, teams load and save without pictures instead of failing.
let photos = true;
// Every column, so ones added later (kind, for DMs) arrive without breaking an older database.
const teamCols = () => '*';
function noPhotoColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error || !photos || !/photo/i.test(error.message ?? '')) return false;
  photos = false;
  return true;
}

let requests = true;

export async function loadTeams(): Promise<Team[]> {
  const id = await me();
  // `accepted` and `invited_by` come with message requests (supabase/upgrades/20261223_message_requests.sql).
  const query = () => supabase.from('team_members').select(`role, ${requests ? 'accepted, invited_by, ' : ''}teams ( ${teamCols()} )`).eq('user_id', id);
  let { data, error } = await query();
  if (noPhotoColumn(error)) ({ data, error } = await query());
  if (error && requests && /accepted|invited_by/i.test(error.message ?? '')) {
    requests = false;
    ({ data, error } = await query());
  }
  if (error) {
    // Stop the placeholders: the list shows what it has and pull-to-refresh tries again.
    useTeams.setState({ loaded: true });
    fail(error, 'Couldn’t load your teams.');
  }
  type Row = { role: 'owner' | 'member'; accepted?: boolean; invited_by?: string | null; teams: Omit<Team, 'role'> | Omit<Team, 'role'>[] | null };
  const teams = ((data ?? []) as unknown as Row[])
    .map((r) => {
      const t = Array.isArray(r.teams) ? r.teams[0] : r.teams;
      return t ? ({ ...t, role: r.role, pending: r.accepted === false, invitedBy: r.invited_by ?? null } as Team) : null;
    })
    .filter((t): t is Team => !!t)
    .sort((a, b) => a.name.localeCompare(b.name));
  useTeams.setState({ teams, loaded: true });
  void loadDmPartners(teams.filter((t) => t.kind === 'dm').map((t) => t.id));
  const askers = teams.flatMap((t) => (t.pending && t.invitedBy ? [t.invitedBy] : []));
  if (askers.length) void profilesById(askers).catch(() => {});
  return teams;
}

export async function createTeam(name: string, members: Profile[], photo?: string | null): Promise<Team> {
  const insert = () =>
    supabase
      .from('teams')
      .insert({ name: name.trim(), ...(photo && photos ? { photo } : {}) })
      .select(teamCols())
      .single<Omit<Team, 'role'>>();
  let { data, error } = await insert();
  if (noPhotoColumn(error)) ({ data, error } = await insert());
  if (error || !data) return fail(error, 'Couldn’t make the team.');
  if (members.length) await addMembers(data.id, members);
  track('team_created', { members: members.length + 1 });
  await loadTeams();
  return { ...data, role: 'owner' };
}

/** Owners: a new team picture (a data URI from pickTeamPhoto), or null to go back to initials. */
export async function setTeamPhoto(teamId: string, photo: string | null): Promise<void> {
  if (!photos) throw new Error('Team pictures aren’t set up on this server yet.');
  const { error } = await supabase.from('teams').update({ photo }).eq('id', teamId);
  if (error) {
    if (noPhotoColumn(error)) throw new Error('Team pictures aren’t set up on this server yet.');
    fail(error, 'Couldn’t change the picture.');
  }
  useTeams.setState((s) => ({ teams: s.teams.map((t) => (t.id === teamId ? { ...t, photo } : t)) }));
}

export async function addMembers(teamId: string, members: Profile[]) {
  const { error } = await supabase.from('team_members').insert(members.map((m) => ({ team_id: teamId, user_id: m.id, role: 'member' })));
  if (error && error.code !== '23505') fail(error, 'Couldn’t add them.');
}

// ---------- invite links ----------

export const inviteUrl = (code: string) => `${config.links.site}/join/${code}`;

/** The team's invite link (made on first ask). Anyone in the team can share it. */
export async function teamInviteLink(teamId: string): Promise<string> {
  const { data, error } = await supabase.rpc('team_invite_code', { t: teamId });
  if (error || !data) return fail(error, 'Couldn’t make an invite link.');
  return inviteUrl(data as string);
}

/** Owners: a new link; the old one stops working. */
export async function resetInviteLink(teamId: string): Promise<string> {
  const { data, error } = await supabase.rpc('team_invite_reset', { t: teamId });
  if (error || !data) return fail(error, 'Couldn’t reset the link.');
  return inviteUrl(data as string);
}

export async function invitePreview(code: string): Promise<{ id: string; name: string; members: number } | null> {
  const { data, error } = await supabase.rpc('team_invite_preview', { code });
  if (error) fail(error, 'Couldn’t open that invite.');
  return ((data ?? []) as { id: string; name: string; members: number }[])[0] ?? null;
}

/** A note as it's shared: what it says now, without its recording or a photo banner. */
export function snapshotOf(note: Note): SharedNote {
  return { id: note.id, title: note.title, summary: note.summary, kind: note.kind, startedAt: note.startedAt, endedAt: note.endedAt, people: note.people, folder: note.folder, blocks: note.blocks, banner: note.banner?.kind === 'photo' ? undefined : note.banner };
}

// ---------- note links ----------

export const noteUrl = (code: string) => `${config.links.site}/n/${code}`;

/**
 * A tentey.com link to this note as it is now. Opening it takes the Tentey app and an account; the
 * web page only names the note. Sharing the same note again updates what the link shows.
 */
export async function noteLink(note: Note): Promise<string> {
  const { data, error } = await supabase.rpc('note_link_share', { p_note_id: note.id, p_note: snapshotOf(note) });
  if (error || !data) return fail(error, 'Couldn’t make a link.');
  track('note_link_shared');
  return noteUrl(data as string);
}

/** The live link for this note, if you've shared one. */
export async function existingNoteLink(noteId: string): Promise<string | null> {
  const { data } = await supabase.from('note_links').select('code').eq('note_id', noteId).maybeSingle();
  return data?.code ? noteUrl(data.code as string) : null;
}

/** Turns the link off: it stops opening for everyone. */
export async function stopNoteLink(noteId: string): Promise<void> {
  const { error } = await supabase.from('note_links').delete().eq('note_id', noteId);
  if (error) fail(error, 'Couldn’t turn the link off.');
}

/** What a note link shows a signed-in person, or null when it was turned off. */
export async function openNoteLink(code: string): Promise<{ note: SharedNote; from: string; mine: boolean } | null> {
  const { data, error } = await supabase.rpc('note_link_open', { p_code: code });
  if (error) fail(error, 'Couldn’t open that note.');
  return (data as { note: SharedNote; from: string; mine: boolean } | null) ?? null;
}

export async function joinTeam(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('join_team', { code });
  if (error || !data) return fail(error, 'Couldn’t join the team.');
  track('team_joined_link');
  await loadTeams();
  return data as string;
}

export async function teamMembers(teamId: string): Promise<(Profile & { role: string })[]> {
  const { data } = await supabase.from('team_members').select('user_id, role').eq('team_id', teamId);
  const rows = data ?? [];
  const byId = await profilesById(rows.map((r) => r.user_id));
  return rows.map((r) => ({ ...(byId[r.user_id] ?? { id: r.user_id, username: 'someone', name: '' }), role: r.role }));
}

export async function leaveTeam(teamId: string) {
  const id = await me();
  const { error } = await supabase.from('team_members').delete().eq('team_id', teamId).eq('user_id', id);
  if (error) fail(error, 'Couldn’t leave the team.');
  await loadTeams();
}

/** Owners only (the database checks): a new name for the team. */
export async function renameTeam(teamId: string, name: string) {
  const { error } = await supabase.from('teams').update({ name: name.trim() }).eq('id', teamId);
  if (error) fail(error, 'Couldn’t rename the team.');
  await loadTeams();
}

/** Owners only: takes someone out of the team. */
export async function removeMember(teamId: string, userId: string) {
  const { error } = await supabase.from('team_members').delete().eq('team_id', teamId).eq('user_id', userId);
  if (error) fail(error, 'Couldn’t remove them.');
}

/** Owners only: deletes the team, its thread and what was shared in it, for everyone. */
export async function deleteTeam(teamId: string) {
  const { error } = await supabase.from('teams').delete().eq('id', teamId);
  if (error) fail(error, 'Couldn’t delete the team.');
  await loadTeams();
}

/** For the Teams list: how many people each team has and its latest message. */
export type TeamActivity = {
  members: number;
  last: { body: string; noteTitle: string | null; at: string; author: string | null; agent: string | null; files?: Attachment[] | null } | null;
  notes: number;
};

type Latest = { team_id: string; body: string; note_title: string | null; created_at: string; author: string | null; agent: string | null; members: number; notes: number; attachments?: Attachment[] | null };

export async function teamActivity(teamIds: string[]): Promise<Record<string, TeamActivity>> {
  if (!teamIds.length) return {};
  // One latest message per chat, so a busy chat can't push the others' out of view. Leaves out
  // people you've blocked. Falls back to the newest 300 messages on a database without it.
  const latest = await supabase.rpc('latest_messages', { ids: teamIds });
  if (!latest.error) {
    const { data: members } = await supabase.from('team_members').select('team_id').in('team_id', teamIds);
    const out: Record<string, TeamActivity> = Object.fromEntries(teamIds.map((id) => [id, { members: 0, last: null, notes: 0 }]));
    for (const m of members ?? []) if (out[m.team_id]) out[m.team_id].members++;
    for (const m of (latest.data ?? []) as Latest[]) {
      const t = out[m.team_id];
      if (!t) continue;
      t.notes = m.notes;
      t.last = { body: m.body, noteTitle: m.note_title, at: m.created_at, author: m.author, agent: m.agent, files: m.attachments ?? null };
    }
    return out;
  }
  const [{ data: members }, { data: messages }] = await Promise.all([
    supabase.from('team_members').select('team_id').in('team_id', teamIds),
    supabase.from('team_messages').select('*').in('team_id', teamIds).order('created_at', { ascending: false }).limit(300),
  ]);
  const out: Record<string, TeamActivity> = Object.fromEntries(teamIds.map((id) => [id, { members: 0, last: null, notes: 0 }]));
  for (const m of members ?? []) if (out[m.team_id]) out[m.team_id].members++;
  for (const m of (messages ?? []) as { team_id: string; body: string; note: SharedNote | null; created_at: string; author: string | null; agent: string | null; attachments?: Attachment[] | null }[]) {
    const t = out[m.team_id];
    if (!t) continue;
    if (m.note) t.notes++;
    if (blocks.getState().ids.has(m.author ?? '')) continue;
    t.last ??= { body: m.body, noteTitle: m.note?.title ?? null, at: m.created_at, author: m.author, agent: m.agent, files: m.attachments ?? null };
  }
  return out;
}

// ---------- direct messages ----------

/** Who each of your DMs is with (DM id → the other person). */
export const dmPartners = create<{ byTeam: Record<string, Profile> }>()(() => ({ byTeam: {} }));

async function loadDmPartners(teamIds: string[]): Promise<void> {
  if (!teamIds.length) return;
  const mine = await me().catch(() => null);
  const { data } = await supabase.from('team_members').select('team_id, user_id').in('team_id', teamIds);
  const rows = (data ?? []).filter((r) => r.user_id !== mine);
  const byId = await profilesById(rows.map((r) => r.user_id));
  dmPartners.setState((s) => ({ byTeam: { ...s.byTeam, ...Object.fromEntries(rows.flatMap((r) => (byId[r.user_id] ? [[r.team_id, byId[r.user_id]]] : []))) } }));
}

/** Opens your DM with someone, making it the first time. Returns its id. */
export async function startDm(other: Profile): Promise<string> {
  const { data, error } = await supabase.rpc('start_dm', { other: other.id });
  if (error || !data) {
    if (error && /start_dm|function/i.test(error.message) && error.code === 'PGRST202') throw new Error('Direct messages aren’t switched on yet.');
    return fail(error, 'Couldn’t start the chat.');
  }
  const id = data as string;
  dmPartners.setState((s) => ({ byTeam: { ...s.byTeam, [id]: other } }));
  track('dm_started');
  await loadTeams().catch(() => {});
  return id;
}

// ---------- message requests ----------

/** Accepts a request: the chat joins your list and you can reply. */
export async function acceptRequest(teamId: string): Promise<void> {
  const { error } = await supabase.rpc('accept_request', { t: teamId });
  if (error) fail(error, 'Couldn’t accept it. Try again.');
  useTeams.setState((s) => ({ teams: s.teams.map((t) => (t.id === teamId ? { ...t, pending: false } : t)) }));
  track('request_accepted');
}

/** Deletes a request. Whoever sent it can't ask again for 30 days, and isn't told. */
export async function declineRequest(teamId: string): Promise<void> {
  const { error } = await supabase.rpc('decline_request', { t: teamId });
  if (error) fail(error, 'Couldn’t delete it. Try again.');
  useTeams.setState((s) => ({ teams: s.teams.filter((t) => t.id !== teamId) }));
  track('request_declined');
}

// Signing out (or into another account) clears whose teams and chats are on screen.
supabase.auth.onAuthStateChange((event) => {
  if (event !== 'SIGNED_OUT') return;
  // The @username belongs to the account that just left; the next one loads its own.
  useSettings.getState().set({ username: '' });
  useTeams.setState({ teams: [], loaded: false });
  dmPartners.setState({ byTeam: {} });
  people.setState({ byId: {} });
});

/** When you last looked at each chat, kept on this phone, for the unread dots. */
export const seen = create<{ at: Record<string, string>; mark: (id: string, at?: string) => void }>()(
  persist(
    // `at` is the newest message's server time, so a phone clock running slow can't leave a dot.
    (set) => ({
      at: {},
      mark: (id, at) =>
        set((s) => {
          const t = at ?? new Date().toISOString();
          return s.at[id] && s.at[id] >= t ? s : { at: { ...s.at, [id]: t } };
        }),
    }),
    { name: 'tentey.seen', storage: createJSONStorage(() => storage) },
  ),
);
/** New in a chat since you last opened it (your own messages don't count). */
export const unread = (a: TeamActivity | undefined, lastSeen: string | undefined, meId?: string) =>
  Boolean(a?.last && a.last.author !== meId && (!lastSeen || a.last.at > lastSeen));

// ---------- channels ----------

/** What General is called in the app. It's the team's default channel and can't be renamed or deleted. */
export const GENERAL = 'general';

/** A channel name as people type it ("#Design team") into the form it's kept in ("design-team"). */
export function cleanChannelName(s: string): string {
  return s
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

/** Why a name won't do, or null when it's fine. */
export function channelNameProblem(name: string, existing: Channel[], self?: string): string | null {
  if (!name) return 'Use letters or numbers.';
  if (name === GENERAL) return 'Every team already has #general.';
  if (existing.some((c) => c.name.toLowerCase() === name && c.id !== self)) return `There’s already a #${name}.`;
  return null;
}

/** Who may rename or delete a channel: whoever made it, and the team's owner. */
export const canManageChannel = (c: Channel, team: Pick<Team, 'role'> | undefined, me: string | undefined) =>
  Boolean(me && (c.created_by === me || team?.role === 'owner'));

export async function loadChannels(teamId: string): Promise<Channel[]> {
  const { data, error } = await supabase.from('team_channels').select('id, team_id, name, created_by, created_at').eq('team_id', teamId).order('created_at');
  if (error) fail(error, 'Couldn’t load the channels.');
  return (data ?? []) as Channel[];
}

export async function createChannel(teamId: string, raw: string, existing: Channel[] = []): Promise<Channel> {
  const name = cleanChannelName(raw);
  const problem = channelNameProblem(name, existing);
  if (problem) throw new Error(problem);
  const { data, error } = await supabase.from('team_channels').insert({ team_id: teamId, name }).select('id, team_id, name, created_by, created_at').single();
  if (error?.code === '23505') throw new Error(`There’s already a #${name}.`);
  if (error || !data) return fail(error, 'Couldn’t make the channel.');
  track('channel_created');
  return data as Channel;
}

export async function renameChannel(channel: Channel, raw: string, existing: Channel[] = []): Promise<string> {
  const name = cleanChannelName(raw);
  const problem = channelNameProblem(name, existing, channel.id);
  if (problem) throw new Error(problem);
  const { error } = await supabase.from('team_channels').update({ name }).eq('id', channel.id);
  if (error?.code === '23505') throw new Error(`There’s already a #${name}.`);
  if (error) fail(error, 'Couldn’t rename the channel.');
  return name;
}

/** Deletes a channel and everything said in it, for everyone. */
export async function deleteChannel(id: string): Promise<void> {
  const { error } = await supabase.from('team_channels').delete().eq('id', id);
  if (error) fail(error, 'Couldn’t delete the channel.');
}

/** A team's channels, live: created, renamed and deleted ones show up for everyone. */
// ---------- in-memory cache ----------

/**
 * What each team screen last showed (a channel's thread, the channels, reactions, shared notes),
 * kept while the app runs. Coming back shows it at once and refreshes quietly underneath, instead
 * of a blank list and a reload every time you switch views or teams.
 */
const memo = new Map<string, unknown>();

function useCached<T>(key: string | null, empty: T) {
  const read = useCallback((k: string | null) => (k && memo.has(k) ? (memo.get(k) as T) : empty), [empty]);
  const [state, setState] = useState<{ key: string | null; value: T }>(() => ({ key, value: read(key) }));
  const value = state.key === key ? state.value : read(key);
  const set = useCallback(
    (next: T | ((cur: T) => T)) =>
      setState((s) => {
        const base = s.key === key ? s.value : read(key);
        const v = typeof next === 'function' ? (next as (cur: T) => T)(base) : next;
        if (key) memo.set(key, v);
        return { key, value: v };
      }),
    [key, read],
  );
  return [value, set, key ? memo.has(key) : false] as const;
}

const NO_MESSAGES: TeamMessage[] = [];
const NO_CHANNELS: Channel[] = [];
const NO_REACTIONS: Reaction[] = [];

export function useChannels(teamId: string | undefined) {
  const [channels, setChannels, cached] = useCached<Channel[]>(teamId ? `channels:${teamId}` : null, NO_CHANNELS);
  const [fetched, setLoaded] = useState(false);
  const loaded = cached || fetched;
  useEffect(() => {
    if (!teamId) return;
    let alive = true;
    setLoaded(false);
    loadChannels(teamId)
      .then((c) => alive && setChannels(c))
      .catch(() => {})
      .finally(() => alive && setLoaded(true));
    const sub = supabase
      .channel(`channels:${teamId}:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_channels', filter: `team_id=eq.${teamId}` }, (p) => {
        const c = p.new as Channel;
        if (alive) setChannels((cur) => (cur.some((x) => x.id === c.id) ? cur : [...cur, c]));
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_channels', filter: `team_id=eq.${teamId}` }, (p) => {
        const c = p.new as Channel;
        if (alive) setChannels((cur) => cur.map((x) => (x.id === c.id ? c : x)));
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'team_channels' }, (p) => {
        const id = (p.old as { id?: string }).id;
        if (alive && id) setChannels((cur) => cur.filter((x) => x.id !== id));
      })
      .subscribe();
    return () => {
      alive = false;
      void supabase.removeChannel(sub);
    };
  }, [teamId, setChannels]);
  /** Shows a change you just made at once; the live feed confirms it. */
  const local = {
    add: (c: Channel) => setChannels((cur) => (cur.some((x) => x.id === c.id) ? cur : [...cur, c])),
    rename: (id: string, name: string) => setChannels((cur) => cur.map((x) => (x.id === id ? { ...x, name } : x))),
    remove: (id: string) => setChannels((cur) => cur.filter((x) => x.id !== id)),
  };
  return { channels, loaded, local };
}

// ---------- shared notes ----------

/** Notes from a meeting or a call: what the Meetings view lists. */
export const isMeeting = (n: SharedNote) => n.kind === 'meeting' || n.kind === 'call';

/** Every note shared into a team, in any channel, newest first. */
export async function loadSharedNotes(teamId: string, limit = 200): Promise<TeamMessage[]> {
  const { data, error } = await supabase
    .from('team_messages')
    .select(MESSAGE_COLUMNS)
    .eq('team_id', teamId)
    .not('note', 'is', null)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) fail(error, 'Couldn’t load the shared notes.');
  const list = (data ?? []) as unknown as TeamMessage[];
  await profilesById(list.flatMap((m) => (m.author ? [m.author] : [])));
  return list;
}

/**
 * A team's shared notes for the Notes and Meetings views: the cached list at once (null only the
 * first time), refreshed whenever the view opens and on pull-to-refresh.
 */
export function useSharedNotes(teamId: string) {
  const key = `shared:${teamId}`;
  const [items, setItems] = useCached<TeamMessage[] | null>(key, null);
  const refresh = useCallback(
    () =>
      loadSharedNotes(teamId)
        .then((list) => setItems(list))
        .catch(() => setItems((cur) => cur ?? [])),
    [teamId, setItems],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { items, refresh };
}

// ---------- the thread ----------

// Every column, so ones added later (an agent's card) arrive without breaking an older database.
const MESSAGE_COLUMNS = '*';

const inScope = (m: TeamMessage, scope: ThreadScope) =>
  'parent' in scope ? m.id === scope.parent || m.reply_to === scope.parent : (m.channel_id ?? null) === scope.channel;

/** One channel's latest messages (with the replies under them), or one message and its replies; oldest first. */
export async function loadThread(teamId: string, scope: ThreadScope, limit = 300): Promise<TeamMessage[]> {
  let q = supabase.from('team_messages').select(MESSAGE_COLUMNS).eq('team_id', teamId);
  if ('parent' in scope) q = q.or(`id.eq.${scope.parent},reply_to.eq.${scope.parent}`);
  else q = scope.channel ? q.eq('channel_id', scope.channel) : q.is('channel_id', null);
  const { data, error } = await q.order('created_at', { ascending: false }).limit(limit);
  if (error) fail(error, 'Couldn’t load the thread.');
  const list = ((data ?? []) as unknown as TeamMessage[]).reverse();
  await profilesById(list.flatMap((m) => (m.author ? [m.author] : [])));
  return list;
}

/** Deletes one of your own messages (and the replies under it) for everyone in the team, with its photos and PDFs. */
export async function deleteMessage(id: string, files?: Attachment[] | null): Promise<void> {
  const { error } = await supabase.from('team_messages').delete().eq('id', id);
  if (error) throw new Error('Couldn’t delete that message. Try again.');
  hidden.setState((s) => ({ ids: new Set(s.ids).add(id) }));
  void removeFiles(files).catch(() => {});
}

/**
 * Posts to a channel (`channelId`; none is General) or, with replyTo, under a message (where it
 * takes that message's channel), and returns the new message's id.
 */
export async function postMessage(teamId: string, body: string, note?: Note, replyTo?: string, channelId?: string | null, files?: Attachment[], live?: Pick<SharedNote, 'doc' | 'docKind'>): Promise<string> {
  const snapshot: SharedNote | null = note ? { ...snapshotOf(note), ...live } : null;
  const row = {
    team_id: teamId,
    body: body.trim(),
    note: snapshot,
    reply_to: replyTo ?? null,
    ...(channelId && !replyTo ? { channel_id: channelId } : {}),
    ...(files?.length ? { attachments: files } : {}),
  };
  const { data, error } = await supabase.from('team_messages').insert(row).select('id').single();
  if (error || !data) {
    // Nothing posted, so the files it carried come back off the server.
    if (files?.length) {
      void removeFiles(files).catch(() => {});
      if (/attachments/i.test(error?.message ?? '')) throw new Error('Photos and PDFs aren’t switched on for chats yet.');
    }
    return fail(error, 'Couldn’t send that.');
  }
  notifyTeam(teamId, data.id as string);
  if (note) {
    track('note_shared_team');
    // A teammate may have recorded the same meeting: Tentey checks and, if so, posts one combined note.
    if (note.source === 'heard') void mergeIfSame(teamId, data.id as string);
  }
  return data.id as string;
}

/**
 * A channel of a team (or one message and its replies), live: loads it, then appends messages as
 * teammates post. Switching channels reloads.
 */
export function useThread(teamId: string | undefined, scope: ThreadScope) {
  const scopeKey = 'parent' in scope ? `p:${scope.parent}` : `c:${scope.channel ?? GENERAL}`;
  const key = teamId ? `thread:${teamId}:${scopeKey}` : null;
  const [messages, setMessages, cached] = useCached<TeamMessage[]>(key, NO_MESSAGES);
  const [fetching, setLoading] = useState(!cached);
  // Only a list we've never shown counts as loading; a cached one refreshes without a spinner.
  const loading = fetching && !cached;
  useEffect(() => {
    if (!teamId) return;
    const s: ThreadScope = scopeKey.startsWith('p:') ? { parent: scopeKey.slice(2) } : { channel: scopeKey === `c:${GENERAL}` ? null : scopeKey.slice(2) };
    let alive = true;
    setLoading(true);
    loadThread(teamId, s)
      .then((m) => alive && setMessages(m))
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    const channel = supabase
      // A unique topic per screen, so a reply view and the chat under it don't share (and close) one.
      .channel(`team:${teamId}:${scopeKey}:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_messages', filter: `team_id=eq.${teamId}` }, async (p) => {
        const m = { channel_id: null, ...(p.new as Partial<TeamMessage>) } as TeamMessage;
        if (!inScope(m, s)) return;
        if (m.author) await profilesById([m.author]);
        if (alive) setMessages((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m]));
      })
      // Pins and unpins.
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_messages', filter: `team_id=eq.${teamId}` }, (p) => {
        const m = p.new as TeamMessage;
        if (alive) setMessages((cur) => cur.map((x) => (x.id === m.id ? { ...x, pinned_at: m.pinned_at, pinned_by: m.pinned_by } : x)));
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'team_messages' }, (p) => {
        const id = (p.old as { id?: string }).id;
        if (alive && id) setMessages((cur) => cur.filter((x) => x.id !== id && x.reply_to !== id));
      })
      .subscribe();
    return () => {
      alive = false;
      void supabase.removeChannel(channel);
    };
  }, [teamId, scopeKey, setMessages]);
  const pin = async (messageId: string, on: boolean) => {
    // Show it right away; the live feed confirms.
    setMessages((cur) => cur.map((x) => (x.id === messageId ? { ...x, pinned_at: on ? new Date().toISOString() : null } : x)));
    const { error } = await supabase.rpc('pin_message', { m: messageId, pin: on });
    if (error) {
      setMessages((cur) => cur.map((x) => (x.id === messageId ? { ...x, pinned_at: on ? null : x.pinned_at } : x)));
      fail(error, on ? 'Couldn’t pin that.' : 'Couldn’t unpin that.');
    }
  };
  const reactions = useReactions(teamId);
  return { messages, loading, pin, ...reactions };
}

/** Reactions in a team's thread, live, and toggling your own (shown at once, then confirmed). */
function useReactions(teamId: string | undefined) {
  const [reactions, setReactions] = useCached<Reaction[]>(teamId ? `reactions:${teamId}` : null, NO_REACTIONS);
  const latest = useRef(reactions);
  latest.current = reactions;
  /** Your reactions on their way to the server (see lib/toggles). */
  const toggles = useRef(makeToggles());
  useEffect(() => {
    if (!teamId) return;
    let alive = true;
    void supabase
      .from('team_reactions')
      .select('id, message_id, user_id, agent, emoji')
      .eq('team_id', teamId)
      .order('created_at', { ascending: false })
      .limit(2000)
      .then(({ data }) => alive && data && setReactions(data as Reaction[]));
    const channel = supabase
      .channel(`reactions:${teamId}:${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'team_reactions', filter: `team_id=eq.${teamId}` }, (p) => {
        const r = p.new as Reaction;
        // Your own tick arriving after you've already unticked it again: its delete is on the way.
        if (toggles.current.turningOff(`${r.message_id}|${r.emoji}`, r.user_id)) return;
        if (alive) setReactions((cur) => [r, ...cur.filter((x) => x.id !== r.id && !(x.id.startsWith('local-') && x.message_id === r.message_id && x.emoji === r.emoji && x.user_id === r.user_id))]);
      })
      // Supabase can't filter delete events (they carry only the id), so this hears every team's and
      // drops the ones it has, as the messages and channels feeds do. That way someone else
      // unticking a task shows here too.
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'team_reactions' }, (p) => {
        const id = (p.old as { id?: string }).id;
        if (alive && id) setReactions((cur) => cur.filter((x) => x.id !== id));
      })
      .subscribe();
    return () => {
      alive = false;
      void supabase.removeChannel(channel);
    };
  }, [teamId, setReactions]);

  /**
   * Toggles your reaction. Shown at once; the server is brought round one request at a time per
   * message and emoji, so tapping on, off, on quickly (ticking a task) ends where the last tap left it.
   */
  const react = async (messageId: string, emoji: string) => {
    const { data } = await supabase.auth.getSession();
    const me = data.session?.user.id;
    if (!me) return;
    const isMine = (r: Reaction) => r.message_id === messageId && r.user_id === me && r.emoji === emoji;
    await toggles.current.flip(`${messageId}|${emoji}`, me, latest.current.some(isMine), {
      on: async () => {
        const { error } = await supabase.from('team_reactions').insert({ message_id: messageId, emoji });
        // Already there (another of your devices): that's on.
        if (error && error.code !== '23505') fail(offline(error), 'Couldn’t react to that.');
        track('message_reacted');
      },
      off: async () => {
        const { error } = await supabase.from('team_reactions').delete().match({ message_id: messageId, user_id: me, emoji });
        if (error) fail(offline(error), 'Couldn’t undo that.');
      },
      show: (on) =>
        setReactions((cur) =>
          on === cur.some(isMine)
            ? cur
            : on
              ? [{ id: `local-${Date.now()}`, message_id: messageId, user_id: me, agent: null, emoji }, ...cur]
              : cur.filter((r) => !isMine(r)),
        ),
    });
  };

  return { reactions, react };
}

/** A shared note as plain text (for copying it out of a thread). */
export const sharedAsText = (n: SharedNote) =>
  noteAsText({ ...n, status: 'ready', source: 'written', endedAt: n.startedAt, updatedAt: n.startedAt, seconds: 0, remember: [] });

// ---------- texting Tentey (Sendblue) ----------

export async function phoneLinkCode(): Promise<string> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const { data, error } = await supabase.rpc('phone_link_code', { tz });
  if (error || typeof data !== 'string') return fail(error, 'Couldn’t make a code.');
  return data;
}

export async function phoneLinkStatus(): Promise<{ linked: boolean; last4: string | null }> {
  const { data } = await supabase.rpc('phone_link_status');
  const row = Array.isArray(data) ? data[0] : data;
  return { linked: Boolean(row?.linked), last4: row?.last4 ?? null };
}

export async function phoneUnlink(): Promise<void> {
  const { error } = await supabase.rpc('phone_unlink');
  if (error) fail(error, 'Couldn’t unlink your phone.');
}

// ---------- reporting and blocking (App Store Guideline 1.2) ----------

export type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'other';

/** Files a report on a message. The server copies what was said and who said it. */
export async function reportMessage(messageId: string, reason: ReportReason): Promise<void> {
  const { data, error } = await supabase.from('content_reports').insert({ message_id: messageId, reason }).select('id').single();
  if (error) throw new Error('Couldn’t send the report. Try again.');
  hidden.setState((s) => ({ ids: new Set(s.ids).add(messageId) }));
  if (data?.id) notifyReport(data.id as string);
}

/** Messages you reported: hidden from you straight away. */
export const hidden = create<{ ids: Set<string> }>()(() => ({ ids: new Set() }));

/** People you've blocked. Their messages are hidden from you. */
export const blocks = create<{ ids: Set<string>; loaded: boolean }>()(() => ({ ids: new Set(), loaded: false }));

export async function loadBlocks(): Promise<void> {
  const [{ data }, { data: reported }] = await Promise.all([
    supabase.from('user_blocks').select('blocked'),
    // Messages you reported stay hidden from you on every device, not just until the app restarts.
    supabase.from('content_reports').select('message_id').not('message_id', 'is', null),
  ]);
  blocks.setState({ ids: new Set((data ?? []).map((r: { blocked: string }) => r.blocked)), loaded: true });
  const ids = (reported ?? []).map((r: { message_id: string }) => r.message_id);
  if (ids.length) hidden.setState((s) => ({ ids: new Set([...s.ids, ...ids]) }));
}

export async function blockUser(id: string): Promise<void> {
  const { error } = await supabase.from('user_blocks').upsert({ blocked: id }, { onConflict: 'blocker,blocked', ignoreDuplicates: true });
  if (error) throw new Error('Couldn’t block them. Try again.');
  blocks.setState((s) => ({ ids: new Set(s.ids).add(id) }));
}

export async function unblockUser(id: string): Promise<void> {
  const { error } = await supabase.from('user_blocks').delete().eq('blocked', id);
  if (error) throw new Error('Couldn’t unblock them. Try again.');
  blocks.setState((s) => {
    const ids = new Set(s.ids);
    ids.delete(id);
    return { ids };
  });
}
