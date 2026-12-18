import { supabase } from './supabase';

/**
 * Profile and team calls for setup. They use the same tables and database functions as the phone
 * app (src/services/social.ts), so a username or team made here is the same one there.
 */

export type Profile = { id: string; username: string; name: string | null };
export type InvitePreview = { id: string; name: string; members: number };

export const USERNAME = /^[a-z0-9_.]{3,20}$/;
export const cleanUsername = (s: string) =>
  s
    .trim()
    .replace(/^@/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, 20);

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

/** Your profile as last seen on this computer, so the app opens with your name already there. */
export function cachedProfile(userId: string): Profile | null {
  try {
    return JSON.parse(localStorage.getItem(`tentey.profile.${userId}`) ?? 'null') as Profile | null;
  } catch {
    return null;
  }
}
const remember = (p: Profile | null) => p && localStorage.setItem(`tentey.profile.${p.id}`, JSON.stringify(p));

export async function myProfile(): Promise<Profile | null> {
  const id = await me();
  const { data, error } = await supabase.from('profiles').select('id, username, name').eq('id', id).maybeSingle();
  if (error) fail(error, 'Couldn’t load your profile.');
  remember(data);
  return data;
}

// Answers already looked up, so going back and forth never waits on the network twice.
const freeCache = new Map<string, boolean>();
const inviteCache = new Map<string, InvitePreview | null>();

export async function usernameFree(username: string): Promise<boolean> {
  const u = cleanUsername(username);
  if (!USERNAME.test(u)) return false;
  if (freeCache.has(u)) return freeCache.get(u)!;
  const { data } = await supabase.from('profiles').select('id').eq('username', u).maybeSingle();
  const free = !data || data.id === (await me());
  freeCache.set(u, free);
  return free;
}

/** Whether a username is already known to be free or taken, without asking. */
export const knownFree = (username: string) => freeCache.get(cleanUsername(username));

/** Claims (or changes) your @username and display name. */
export async function saveProfile(username: string, name: string): Promise<Profile> {
  const id = await me();
  const u = cleanUsername(username);
  if (!USERNAME.test(u)) throw new Error('Use 3 to 20 letters, numbers, dots or underscores.');
  const { data, error } = await supabase.from('profiles').upsert({ id, username: u, name: name.trim() }).select('id, username, name').single();
  if (error || !data) {
    if (/duplicate|unique/i.test(error?.message ?? '')) throw new Error('That username was just taken. Try another.');
    return fail(error, 'Couldn’t save your username.');
  }
  remember(data);
  return data;
}

/** How many teams you're in (direct messages don't count). */
export async function teamCount(): Promise<number> {
  const id = await me();
  const { data, error } = await supabase.from('team_members').select('teams ( * )').eq('user_id', id);
  if (error) fail(error, 'Couldn’t load your teams.');
  type Row = { teams: { kind?: string } | { kind?: string }[] | null };
  return ((data ?? []) as unknown as Row[]).map((r) => (Array.isArray(r.teams) ? r.teams[0] : r.teams)).filter((t) => t && t.kind !== 'dm').length;
}

/** Makes a team; the database adds you as its owner. */
export async function createTeam(name: string): Promise<{ id: string }> {
  const { data, error } = await supabase.from('teams').insert({ name: name.trim() }).select('id').single();
  if (error || !data) return fail(error, 'Couldn’t make the team.');
  return data;
}

/** Accepts a whole invite link (tentey.com/join/abc123) or just the code. */
export function inviteCode(input: string): string {
  const text = input.trim();
  const hit = text.match(/\/join\/([^/?#\s]+)/i);
  return (hit ? hit[1]! : text).trim();
}

export async function invitePreview(code: string): Promise<InvitePreview | null> {
  if (inviteCache.has(code)) return inviteCache.get(code)!;
  const { data, error } = await supabase.rpc('team_invite_preview', { code });
  if (error) fail(error, 'Couldn’t open that invite.');
  const preview = ((data ?? []) as InvitePreview[])[0] ?? null;
  inviteCache.set(code, preview);
  return preview;
}

export async function joinTeam(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('join_team', { code });
  if (error || !data) return fail(error, 'Couldn’t join the team.');
  return data as string;
}
