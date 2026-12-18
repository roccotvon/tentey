/**
 * Teams: the same teams as the phone (`teams` rows that aren't direct messages). The desktop shows
 * them in the sidebar, as tentey.com draws it, and opens each one's General chat in Chats. Making a
 * team, its invite link and joining by link use the phone's tables and database functions.
 */
import { useEffect, useState } from 'react';

import { profilesById, personById, displayName } from '@/lib/chats';
import { supabase } from '@/lib/supabase';

export type Team = { id: string; name: string; createdAt: string; role: 'owner' | 'member'; members: string[] };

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

type Row = { role: 'owner' | 'member'; accepted?: boolean; teams: { id: string; name: string; kind?: string; created_at: string } | null | { id: string; name: string; kind?: string; created_at: string }[] };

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
  const { data: rows } = await supabase.from('team_members').select('team_id, user_id').in('team_id', teams.map((r) => r.t.id));
  const members = new Map<string, string[]>();
  for (const m of (rows ?? []) as { team_id: string; user_id: string }[]) members.set(m.team_id, [...(members.get(m.team_id) ?? []), m.user_id]);
  await profilesById([...new Set([...members.values()].flat())]);
  return teams
    .map(({ role, t }) => ({ id: t.id, name: t.name, createdAt: t.created_at, role, members: members.get(t.id) ?? [id] }))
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
