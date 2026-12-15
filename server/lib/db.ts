/**
 * Server-side reads and writes to Supabase with the service role, for the parts that run without
 * the user's session (texting Tentey). Plain PostgREST over fetch; nothing here is reachable from the app.
 *
 * Server env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { env } from './http.js';

export const dbReady = () => Boolean(env('SUPABASE_URL') && env('SUPABASE_SERVICE_ROLE_KEY'));

async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = (env('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const res = await fetch(`${base}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`supabase ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return (await res.json().catch(() => null)) as T;
}

export type PhoneLink = { user_id: string; phone: string | null; timezone: string };

export async function linkByPhone(phone: string): Promise<PhoneLink | null> {
  const rows = await rest<PhoneLink[]>(`phone_links?phone=eq.${encodeURIComponent(phone)}&select=user_id,phone,timezone&limit=1`);
  return rows?.[0] ?? null;
}

export async function linkByUser(userId: string): Promise<PhoneLink | null> {
  const rows = await rest<PhoneLink[]>(`phone_links?user_id=eq.${encodeURIComponent(userId)}&select=user_id,phone,timezone&limit=1`);
  return rows?.[0] ?? null;
}

/** Claims a phone for the account whose live code this is. Returns the user id, or null for a wrong or expired code. */
export async function claimCode(code: string, phone: string): Promise<string | null> {
  const now = new Date().toISOString();
  const rows = await rest<{ user_id: string }[]>(
    `phone_links?code=eq.${encodeURIComponent(code)}&code_expires=gt.${encodeURIComponent(now)}&select=user_id&limit=1`,
  );
  const userId = rows?.[0]?.user_id;
  if (!userId) return null;
  // One account per phone: free it from any older link first.
  await rest(`phone_links?phone=eq.${encodeURIComponent(phone)}&user_id=neq.${userId}`, { method: 'PATCH', body: JSON.stringify({ phone: null, linked_at: null }) });
  await rest(`phone_links?user_id=eq.${userId}`, { method: 'PATCH', body: JSON.stringify({ phone, linked_at: now, code: null, code_expires: null }) });
  return userId;
}

/** What the app keeps in notes.data: the fields Tentey reads back. */
export type CloudNote = {
  id: string;
  title: string;
  summary: string;
  startedAt: number;
  people?: string[];
  folder?: string;
  remember?: string[];
  blocks?: { type: string; text: string; done?: boolean; due?: string }[];
};

export async function recentNotes(userId: string, limit = 80): Promise<CloudNote[]> {
  const rows = await rest<{ data: CloudNote }[]>(
    `notes?owner=eq.${encodeURIComponent(userId)}&deleted=is.false&select=data&order=started_at.desc&limit=${limit}`,
  );
  return (rows ?? []).map((r) => r.data).filter((n) => n && typeof n.id === 'string');
}

export async function noteById(userId: string, id: string): Promise<CloudNote | null> {
  const rows = await rest<{ data: CloudNote }[]>(
    `notes?owner=eq.${encodeURIComponent(userId)}&id=eq.${encodeURIComponent(id)}&deleted=is.false&select=data&limit=1`,
  );
  return rows?.[0]?.data ?? null;
}

export type FreeKind = 'notes' | 'ask' | 'transcribe' | 'day';

/** Takes one of this month's free `kind` for a user without Pro. False when they've used them all. */
export async function useFree(userId: string, kind: FreeKind, cap: number): Promise<boolean> {
  const ok = await rest<boolean>('rpc/use_free', { method: 'POST', body: JSON.stringify({ p_user: userId, p_kind: kind, p_cap: cap }) });
  return ok === true;
}

/** The account a connector key belongs to (the key is looked up by its SHA-256 hash), or null. */
export async function userByMcpKey(key: string): Promise<string | null> {
  const bytes = new TextEncoder().encode(key);
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
  const rows = await rest<{ user_id: string }[]>(`mcp_keys?key_hash=eq.${hash}&select=user_id&limit=1`);
  const user = rows?.[0]?.user_id ?? null;
  if (user) {
    // Best effort, so the app can show when Claude last read the notes.
    void rest(`mcp_keys?user_id=eq.${encodeURIComponent(user)}`, { method: 'PATCH', body: JSON.stringify({ last_used_at: new Date().toISOString() }), headers: { Prefer: 'return=minimal' } }).catch(() => {});
  }
  return user;
}

// ---------- team threads (agents) ----------

export type ThreadRow = {
  id: string;
  author: string | null;
  agent: string | null;
  body: string;
  note: { title?: string; summary?: string; startedAt?: number; endedAt?: number; people?: string[]; merged?: boolean; blocks?: { type: string; text: string; done?: boolean; due?: string }[] } | null;
  created_at: string;
  /** Set on a reply: the message it continues. */
  reply_to?: string | null;
  /** The team channel it was posted in; null is General. Missing before the channels migration. */
  channel_id?: string | null;
};

/** PostgREST filter for one channel of a team (null is General). */
const channelFilter = (channelId: string | null) => (channelId ? `&channel_id=eq.${encodeURIComponent(channelId)}` : '&channel_id=is.null');

export async function isTeamMember(teamId: string, userId: string): Promise<boolean> {
  const rows = await rest<unknown[]>(`team_members?team_id=eq.${encodeURIComponent(teamId)}&user_id=eq.${encodeURIComponent(userId)}&select=user_id&limit=1`);
  return Boolean(rows?.length);
}

/**
 * The thread's latest messages, oldest first. With `channelId` (null is General), only that
 * channel's messages; without it, the whole team's.
 */
export async function teamThread(teamId: string, limit = 60, channelId?: string | null): Promise<ThreadRow[]> {
  const only = channelId === undefined ? '' : channelFilter(channelId);
  const rows = await rest<ThreadRow[]>(
    `team_messages?team_id=eq.${encodeURIComponent(teamId)}${only}&select=*&order=created_at.desc&limit=${limit}`,
  );
  return (rows ?? []).reverse();
}

/** A channel's name, or null for General (or a channel that's gone). */
export async function channelName(channelId: string | null | undefined): Promise<string | null> {
  if (!channelId) return null;
  const rows = await rest<{ name: string }[]>(`team_channels?id=eq.${encodeURIComponent(channelId)}&select=name&limit=1`);
  return rows?.[0]?.name ?? null;
}

export async function teamName(teamId: string): Promise<string> {
  const rows = await rest<{ name: string }[]>(`teams?id=eq.${encodeURIComponent(teamId)}&select=name&limit=1`);
  return rows?.[0]?.name ?? 'the team';
}

export async function displayNames(ids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return {};
  const rows = await rest<{ id: string; username: string; name: string }[]>(`profiles?id=in.(${unique.map(encodeURIComponent).join(',')})&select=id,username,name`);
  return Object.fromEntries((rows ?? []).map((p) => [p.id, p.name || `@${p.username}`]));
}

/** An agent's emoji reaction on a message (the database files it under the message's own team). */
export async function postAgentReaction(messageId: string, agent: string, emoji: string): Promise<void> {
  await rest('team_reactions', { method: 'POST', body: JSON.stringify({ message_id: messageId, agent, emoji }), headers: { Prefer: 'return=minimal,resolution=ignore-duplicates' } });
}

export async function removeAgentReaction(messageId: string, agent: string, emoji: string): Promise<void> {
  await rest(`team_reactions?message_id=eq.${encodeURIComponent(messageId)}&agent=eq.${encodeURIComponent(agent)}&emoji=eq.${encodeURIComponent(emoji)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
}

/**
 * Posts an agent's message and returns its id. A reply lands in its parent's channel (the database
 * sees to it); otherwise in `channelId` (none is General). `card` (an event) needs the skills upgrade.
 */
export async function postAgentMessage(
  teamId: string,
  agent: string,
  body: string,
  note: unknown = null,
  replyTo: string | null = null,
  channelId: string | null = null,
  card: unknown = null,
): Promise<string | null> {
  const row = { team_id: teamId, author: null, agent, body, note, reply_to: replyTo, ...(channelId ? { channel_id: channelId } : {}), ...(card ? { card } : {}) };
  const rows = await rest<{ id: string }[]>('team_messages?select=id', { method: 'POST', body: JSON.stringify(row) });
  return rows?.[0]?.id ?? null;
}

export type SkillRow = { slug: string; name: string; description: string; icon: string; places: string[]; instructions: string };

/** A team's own skills and the ones it added from the gallery. Empty before the skills upgrade. */
export async function teamSkillRows(teamId: string): Promise<SkillRow[]> {
  const rows = await rest<SkillRow[]>(`team_skills?team_id=eq.${encodeURIComponent(teamId)}&select=slug,name,description,icon,places,instructions&order=created_at.asc&limit=100`);
  return rows ?? [];
}

/** Push tokens of everyone in a team but one person (the author, who doesn't need telling). */
export async function memberPushTokens(teamId: string, exceptUser: string | null): Promise<string[]> {
  const members = await rest<{ user_id: string }[]>(`team_members?team_id=eq.${encodeURIComponent(teamId)}&select=user_id`);
  const ids = (members ?? []).map((m) => m.user_id).filter((id) => id !== exceptUser);
  if (!ids.length) return [];
  const rows = await rest<{ token: string }[]>(`push_tokens?user_id=in.(${ids.map(encodeURIComponent).join(',')})&select=token`);
  return [...new Set((rows ?? []).map((r) => r.token))];
}

export async function dropPushTokens(tokens: string[]): Promise<void> {
  if (!tokens.length) return;
  await rest(`push_tokens?token=in.(${tokens.map((t) => `"${encodeURIComponent(t)}"`).join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
}

/** One message, to check who wrote it before telling the team about it. */
export async function teamMessage(teamId: string, id: string): Promise<ThreadRow | null> {
  const rows = await rest<ThreadRow[]>(
    `team_messages?team_id=eq.${encodeURIComponent(teamId)}&id=eq.${encodeURIComponent(id)}&select=*&limit=1`,
  );
  return rows?.[0] ?? null;
}

// ---------- invite link previews ----------

export type InviteTeam = { id: string; name: string; photo: string | null; members: number };

/**
 * What an invite link is for, for its link preview: the team's name, picture and size. Only for a
 * live code, so a reset link stops previewing too. Works before the `photo` column exists.
 */
export async function teamByInvite(code: string): Promise<InviteTeam | null> {
  if (!/^[A-Za-z0-9]{6,32}$/.test(code)) return null;
  type Row = { id: string; name: string; photo?: string | null };
  const q = (cols: string) => rest<Row[]>(`teams?invite_code=eq.${encodeURIComponent(code)}&select=${cols}&limit=1`);
  const rows = await q('id,name,photo').catch(() => q('id,name'));
  const team = rows?.[0];
  if (!team) return null;
  const members = await rest<{ user_id: string }[]>(`team_members?team_id=eq.${team.id}&select=user_id&limit=500`).catch(() => []);
  return { id: team.id, name: team.name, photo: team.photo ?? null, members: members?.length ?? 0 };
}
