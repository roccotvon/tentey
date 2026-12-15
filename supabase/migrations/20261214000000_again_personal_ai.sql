-- Tentey 2.0: profiles with @usernames, cloud copies of notes, teams that share notes and talk,
-- and phone links for texting Tentey (Sendblue). Every table is behind RLS.

create extension if not exists citext;

-- Profiles: who you are to other people. Readable by any signed-in user (to find teammates by username).
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username citext not null unique check (username ~ '^[a-z0-9_.]{3,20}$'),
  name text not null default '' check (char_length(name) <= 80),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles are visible to signed-in users" on public.profiles for select to authenticated using (true);
create policy "you create your own profile" on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy "you edit your own profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Notes: the cloud copy of each note (the phone is the source; this lets Ask-by-text and new phones see them).
create table public.notes (
  id text primary key,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  title text not null default '',
  folder text,
  started_at timestamptz not null,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
create index notes_owner_started on public.notes (owner, started_at desc);
alter table public.notes enable row level security;
create policy "you read your notes" on public.notes for select to authenticated using (owner = (select auth.uid()));
create policy "you add your notes" on public.notes for insert to authenticated with check (owner = (select auth.uid()));
create policy "you change your notes" on public.notes for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "you delete your notes" on public.notes for delete to authenticated using (owner = (select auth.uid()));

-- Teams.
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create table public.team_members (
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index team_members_user on public.team_members (user_id);

create or replace function public.is_team_member(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.team_members m where m.team_id = t and m.user_id = (select auth.uid()));
$$;
create or replace function public.is_team_owner(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.team_members m where m.team_id = t and m.user_id = (select auth.uid()) and m.role = 'owner');
$$;

-- Whoever makes a team owns it.
create or replace function public.add_team_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.team_members (team_id, user_id, role) values (new.id, new.created_by, 'owner');
  return new;
end;
$$;
create trigger teams_add_owner after insert on public.teams for each row execute function public.add_team_owner();

alter table public.teams enable row level security;
create policy "members see their teams" on public.teams for select to authenticated using (public.is_team_member(id) or created_by = (select auth.uid()));
create policy "anyone signed in makes a team" on public.teams for insert to authenticated with check (created_by = (select auth.uid()));
create policy "owners rename teams" on public.teams for update to authenticated using (public.is_team_owner(id));
create policy "owners delete teams" on public.teams for delete to authenticated using (public.is_team_owner(id));

alter table public.team_members enable row level security;
create policy "members see who's in their teams" on public.team_members for select to authenticated using (public.is_team_member(team_id));
create policy "owners add people" on public.team_members for insert to authenticated with check (public.is_team_owner(team_id) and role = 'member');
create policy "owners remove people, anyone leaves" on public.team_members for delete to authenticated using (public.is_team_owner(team_id) or user_id = (select auth.uid()));

-- Team thread: messages and shared notes (a shared note is a message carrying a snapshot of it).
create table public.team_messages (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  -- A person wrote it (author), or an agent the team called into the thread (agent). Never both.
  author uuid default auth.uid() references auth.users (id) on delete cascade,
  agent text check (agent in ('tentey', 'recap', 'draft')),
  body text not null default '' check (char_length(body) <= 8000),
  note jsonb,
  created_at timestamptz not null default now(),
  check (char_length(body) > 0 or note is not null),
  check ((author is null) <> (agent is null))
);
create index team_messages_team_created on public.team_messages (team_id, created_at desc);
alter table public.team_messages enable row level security;
create policy "members read the thread" on public.team_messages for select to authenticated using (public.is_team_member(team_id));
-- People post as themselves only; agent replies are written by the server with the service role.
create policy "members post" on public.team_messages for insert to authenticated with check (author = (select auth.uid()) and agent is null and public.is_team_member(team_id));
create policy "you delete your messages" on public.team_messages for delete to authenticated using (author = (select auth.uid()));
alter publication supabase_realtime add table public.team_messages;

-- Phone links for texting Tentey. Only the server (service role) reads phone numbers.
create table public.phone_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  phone text unique,
  code text,
  code_expires timestamptz,
  linked_at timestamptz,
  timezone text not null default 'UTC'
);
alter table public.phone_links enable row level security;
-- No policies: the app goes through the functions below; the server uses the service role.

-- A fresh 6-digit code to text to Tentey's number. Valid 15 minutes.
create or replace function public.phone_link_code(tz text default 'UTC') returns text
language plpgsql volatile security definer set search_path = '' as $$
declare c text := lpad((floor(random() * 1000000))::int::text, 6, '0');
begin
  if (select auth.uid()) is null then raise exception 'sign in first'; end if;
  insert into public.phone_links (user_id, code, code_expires, timezone)
  values ((select auth.uid()), c, now() + interval '15 minutes', left(coalesce(tz, 'UTC'), 64))
  on conflict (user_id) do update set code = excluded.code, code_expires = excluded.code_expires, timezone = excluded.timezone;
  return c;
end;
$$;

-- Whether your phone is linked, and its last digits.
create or replace function public.phone_link_status() returns table (linked boolean, last4 text)
language sql stable security definer set search_path = '' as $$
  select phone is not null, right(phone, 4) from public.phone_links where user_id = (select auth.uid());
$$;

create or replace function public.phone_unlink() returns void
language sql volatile security definer set search_path = '' as $$
  update public.phone_links set phone = null, linked_at = null where user_id = (select auth.uid());
$$;

revoke all on function public.phone_link_code(text), public.phone_link_status(), public.phone_unlink() from public, anon;
grant execute on function public.phone_link_code(text), public.phone_link_status(), public.phone_unlink() to authenticated;
revoke all on function public.is_team_member(uuid), public.is_team_owner(uuid) from public, anon;
grant execute on function public.is_team_member(uuid), public.is_team_owner(uuid) to authenticated;

-- ---------- free tier ----------
-- Tentey is freemium: without Pro, each account gets a monthly allowance of notes, Ask texts and
-- transcription. The server counts here with the service role; the app can only read its own row.
create table if not exists public.free_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  month date not null,
  kind text not null check (kind in ('notes', 'ask', 'transcribe', 'day')),
  used integer not null default 0,
  primary key (user_id, month, kind)
);
alter table public.free_usage enable row level security;
create policy "read own free usage" on public.free_usage for select to authenticated using (user_id = (select auth.uid()));

-- Uses one of this month's free `kind` if any are left. Returns whether it was allowed. Atomic, so
-- two calls at once can't both take the last one.
create or replace function public.use_free(p_user uuid, p_kind text, p_cap integer) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare m date := date_trunc('month', now() at time zone 'utc')::date; n integer;
begin
  insert into public.free_usage (user_id, month, kind, used) values (p_user, m, p_kind, 0)
  on conflict (user_id, month, kind) do nothing;
  update public.free_usage set used = used + 1
   where user_id = p_user and month = m and kind = p_kind and used < p_cap
  returning used into n;
  return n is not null;
end;
$$;
revoke all on function public.use_free(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.use_free(uuid, text, integer) to service_role;

-- ---------- Claude connector (MCP) ----------
-- One private key per account lets Claude (or any MCP client) read that account's notes through
-- the server's /api/mcp. Only a SHA-256 hash is stored; the key itself is shown once in the app.
create table if not exists public.mcp_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.mcp_keys enable row level security;
create policy "see your own connector key" on public.mcp_keys for select to authenticated using (user_id = (select auth.uid()));

-- Makes a new key (replacing any old one) and returns it. The old key stops working at once.
create or replace function public.mcp_key_rotate() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare k text := 'tentey_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  if (select auth.uid()) is null then raise exception 'not signed in'; end if;
  insert into public.mcp_keys (user_id, key_hash) values ((select auth.uid()), encode(extensions.digest(k, 'sha256'), 'hex'))
  on conflict (user_id) do update set key_hash = excluded.key_hash, created_at = now(), last_used_at = null;
  return k;
end;
$$;

create or replace function public.mcp_key_revoke() returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.mcp_keys where user_id = (select auth.uid());
$$;

revoke all on function public.mcp_key_rotate(), public.mcp_key_revoke() from public, anon;
grant execute on function public.mcp_key_rotate(), public.mcp_key_revoke() to authenticated;

-- Invite links: https://tentey.xyz/join/<code>. Anyone in a team can share its link; anyone signed
-- in who has the link can join. The owner can reset it, which turns the old link off.
alter table public.teams add column invite_code text unique;

create or replace function public.team_invite_code(t uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.is_team_member(t) then raise exception 'not in this team' using errcode = '42501'; end if;
  select invite_code into c from public.teams where id = t;
  if c is null then
    c := translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/=', 'xyz');
    update public.teams set invite_code = c where id = t;
  end if;
  return c;
end $$;

create or replace function public.team_invite_reset(t uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.is_team_owner(t) then raise exception 'only the owner can reset the link' using errcode = '42501'; end if;
  c := translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/=', 'xyz');
  update public.teams set invite_code = c where id = t;
  return c;
end $$;

-- What an invite is for, so the app can say "Join Project Atlas (4 people)" before you join.
create or replace function public.team_invite_preview(code text) returns table (id uuid, name text, members integer)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, (select count(*)::integer from public.team_members m where m.team_id = t.id)
  from public.teams t where t.invite_code = code;
$$;

create or replace function public.join_team(code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  if (select auth.uid()) is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select id into t from public.teams where invite_code = code;
  if t is null then raise exception 'this invite link is no longer valid' using errcode = 'P0002'; end if;
  insert into public.team_members (team_id, user_id, role) values (t, (select auth.uid()), 'member') on conflict do nothing;
  return t;
end $$;

revoke execute on function public.team_invite_code(uuid), public.team_invite_reset(uuid), public.team_invite_preview(text), public.join_team(text) from public, anon;
grant execute on function public.team_invite_code(uuid), public.team_invite_reset(uuid), public.team_invite_preview(text), public.join_team(text) to authenticated;
