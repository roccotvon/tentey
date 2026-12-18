-- Tentey database schema.
--
-- Run this once on a new Postgres database with Supabase Auth (SQL Editor, or
-- `psql "$DATABASE_URL" -f supabase/schema.sql`). Every table is behind row-level security:
-- the app talks to the database with the public key and each person's own session, and only
-- the server (with the service role key) reads across accounts, for agents, push and texting.
--
-- Changing the schema: edit this file so new installs get the change, and put the upgrade for
-- existing databases in supabase/upgrades/ as a dated .sql file.


-- ==============================================================================================
-- Profiles, notes, teams, messages and phone links
-- ==============================================================================================

-- Profiles with @usernames, cloud copies of notes, teams that share notes and talk,
-- and phone links for texting Tentey (Sendblue). Every table is behind RLS.

create extension if not exists citext;

-- Profiles: who you are to other people. Readable by any signed-in user (to find teammates by username).
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username citext not null unique check (username ~ '^[a-z0-9_.]{3,20}$'),
  name text not null default '' check (char_length(name) <= 80),
  -- A small square JPEG as a data URI (the app shrinks it to 256 px first).
  photo text check (photo is null or (photo like 'data:image/jpeg;base64,%' and char_length(photo) <= 120000)),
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
  -- A small square JPEG as a data URI (the app shrinks it to 256 px first).
  photo text check (photo is null or (photo like 'data:image/jpeg;base64,%' and char_length(photo) <= 120000)),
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
  -- Any of the team's skills, by @name (see team_skills and skills/ in the repo).
  agent text check (agent ~ '^[a-z0-9-]{1,32}$'),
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


-- ==============================================================================================
-- Pinned messages and replies
-- ==============================================================================================

-- Pinned messages and replies. Anyone in a team can pin a message (a decision, a shared note, an
-- agent's answer) so it stays at the top of the chat, and the conversation about it continues as
-- replies under it, the way Slack pins and threads work.

alter table public.team_messages
  add column pinned_at timestamptz,
  add column pinned_by uuid references auth.users (id) on delete set null,
  add column reply_to uuid references public.team_messages (id) on delete cascade;

create index team_messages_replies on public.team_messages (reply_to, created_at) where reply_to is not null;
create index team_messages_pinned on public.team_messages (team_id, pinned_at desc) where pinned_at is not null;

-- A reply must be to a message in the same team, and only one level deep.
create or replace function public.team_reply_ok(t uuid, parent uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select parent is null
    or exists (select 1 from public.team_messages p where p.id = parent and p.team_id = t and p.reply_to is null);
$$;
revoke all on function public.team_reply_ok(uuid, uuid) from public, anon;
grant execute on function public.team_reply_ok(uuid, uuid) to authenticated;

drop policy "members post" on public.team_messages;
create policy "members post" on public.team_messages for insert to authenticated
  with check (
    author = (select auth.uid())
    and agent is null
    and pinned_at is null
    and public.is_team_member(team_id)
    and public.team_reply_ok(team_id, reply_to)
  );

-- Pinning goes through this, so nobody can edit someone else's words while pinning them.
create or replace function public.pin_message(m uuid, pin boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t uuid;
begin
  select team_id into t from public.team_messages where id = m and reply_to is null;
  if t is null or not public.is_team_member(t) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.team_messages
     set pinned_at = case when pin then now() else null end,
         pinned_by = case when pin then auth.uid() else null end
   where id = m;
end;
$$;
revoke all on function public.pin_message(uuid, boolean) from public, anon;
grant execute on function public.pin_message(uuid, boolean) to authenticated;


-- ==============================================================================================
-- Push tokens
-- ==============================================================================================

-- Push tokens: one row per device, so teammates' messages and agent replies reach your phone.
-- Only you can see or change your own tokens; the server reads them with the service role.
create table public.push_tokens (
  token text primary key check (char_length(token) between 10 and 200),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  platform text not null default 'ios' check (platform in ('ios', 'android')),
  updated_at timestamptz not null default now()
);
create index push_tokens_user on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
create policy "you see your devices" on public.push_tokens for select to authenticated using (user_id = (select auth.uid()));
create policy "you add your devices" on public.push_tokens for insert to authenticated with check (user_id = (select auth.uid()));
create policy "you update your devices" on public.push_tokens for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "you remove your devices" on public.push_tokens for delete to authenticated using (user_id = (select auth.uid()));


-- ==============================================================================================
-- Reactions
-- ==============================================================================================

-- Emoji reactions on team messages, from people and from the team's agents.
-- team_id is copied from the message by a trigger, so a reaction can never be filed under a team
-- the message isn't in. Agents react through the server (service role), never from the app.

create table public.team_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.team_messages (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid default auth.uid() references auth.users (id) on delete cascade,
  -- Any of the team's skills, by @name (see team_skills and skills/ in the repo).
  agent text check (agent ~ '^[a-z0-9-]{1,32}$'),
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  check ((user_id is null) <> (agent is null))
);
create unique index team_reactions_person on public.team_reactions (message_id, user_id, emoji) where user_id is not null;
create unique index team_reactions_agent on public.team_reactions (message_id, agent, emoji) where agent is not null;
create index team_reactions_team on public.team_reactions (team_id, created_at desc);

create or replace function public.team_reaction_team() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select m.team_id into new.team_id from public.team_messages m where m.id = new.message_id;
  if new.team_id is null then
    raise exception 'message not found' using errcode = '23503';
  end if;
  return new;
end;
$$;
revoke all on function public.team_reaction_team() from public, anon, authenticated;
create trigger team_reactions_team before insert on public.team_reactions for each row execute function public.team_reaction_team();

alter table public.team_reactions enable row level security;
create policy "members see reactions" on public.team_reactions for select to authenticated using (public.is_team_member(team_id));
create policy "members react as themselves" on public.team_reactions for insert to authenticated
  with check (user_id = (select auth.uid()) and agent is null and public.is_team_member(team_id));
create policy "you remove your reactions" on public.team_reactions for delete to authenticated using (user_id = (select auth.uid()));

alter table public.team_reactions replica identity full;
alter publication supabase_realtime add table public.team_reactions;


-- ==============================================================================================
-- Reports and blocks
-- ==============================================================================================

-- Reporting and blocking (App Store Guideline 1.2: apps with content people write to each other
-- must let them report it and block whoever wrote it).

-- A report on a team message. The reporter only says which message and why; a trigger copies the
-- message's team, author and text, so a report can't be filed about something that wasn't said.
create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid not null default auth.uid() references auth.users (id) on delete cascade,
  message_id uuid references public.team_messages (id) on delete set null,
  team_id uuid references public.teams (id) on delete set null,
  reported_user uuid references auth.users (id) on delete set null,
  reported_agent text,
  reason text not null check (reason in ('spam', 'harassment', 'inappropriate', 'other')),
  body_snapshot text check (char_length(body_snapshot) <= 8000),
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  created_at timestamptz not null default now()
);
create index content_reports_open on public.content_reports (created_at desc) where status = 'open';

create or replace function public.content_report_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select tm.team_id, tm.author, tm.agent, tm.body into m from public.team_messages tm where tm.id = new.message_id;
  if not found then raise exception 'message not found' using errcode = '23503'; end if;
  if not public.is_team_member(m.team_id) then raise exception 'not a member' using errcode = '42501'; end if;
  new.reporter := auth.uid();
  new.team_id := m.team_id;
  new.reported_user := m.author;
  new.reported_agent := m.agent;
  new.body_snapshot := left(m.body, 8000);
  new.status := 'open';
  return new;
end;
$$;
revoke all on function public.content_report_fill() from public, anon, authenticated;
create trigger content_reports_fill before insert on public.content_reports for each row execute function public.content_report_fill();

alter table public.content_reports enable row level security;
create policy "you file reports" on public.content_reports for insert to authenticated with check (reporter = (select auth.uid()));
create policy "you see your own reports" on public.content_reports for select to authenticated using (reporter = (select auth.uid()));

-- People you've blocked: their messages are hidden from you everywhere.
create table public.user_blocks (
  blocker uuid not null default auth.uid() references auth.users (id) on delete cascade,
  blocked uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
alter table public.user_blocks enable row level security;
create policy "you see your blocks" on public.user_blocks for select to authenticated using (blocker = (select auth.uid()));
create policy "you block" on public.user_blocks for insert to authenticated with check (blocker = (select auth.uid()));
create policy "you unblock" on public.user_blocks for delete to authenticated using (blocker = (select auth.uid()));


-- ==============================================================================================
-- Channels
-- ==============================================================================================

-- Channels inside a team. Every team has "General" (messages with no channel_id) plus any channels
-- its members make, like #design. A message belongs to one channel; a reply always lives in its
-- parent's channel. Agents read only the channel they were called in.

create table public.team_channels (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40 and lower(btrim(name)) <> 'general'),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index team_channels_team_name on public.team_channels (team_id, lower(name));
create index team_channels_team on public.team_channels (team_id, created_at);

alter table public.team_channels enable row level security;
create policy "members see channels" on public.team_channels for select to authenticated
  using (public.is_team_member(team_id));
create policy "members make channels" on public.team_channels for insert to authenticated
  with check (created_by = (select auth.uid()) and public.is_team_member(team_id));
create policy "creator or owner renames channels" on public.team_channels for update to authenticated
  using (public.is_team_member(team_id) and (created_by = (select auth.uid()) or public.is_team_owner(team_id)))
  with check (public.is_team_member(team_id) and (created_by = (select auth.uid()) or public.is_team_owner(team_id)));
create policy "creator or owner deletes channels" on public.team_channels for delete to authenticated
  using (created_by = (select auth.uid()) or public.is_team_owner(team_id));

-- Renaming is the only change: a channel can't be moved to another team or handed to someone else.
revoke update on public.team_channels from authenticated, anon;
grant update (name) on public.team_channels to authenticated;

-- Deleting a channel deletes its messages (and their replies and reactions) for everyone.
alter table public.team_messages
  add column channel_id uuid references public.team_channels (id) on delete cascade;
create index team_messages_channel on public.team_messages (team_id, channel_id, created_at desc);

-- On every insert (the app's and the server's): a reply takes its parent's channel, and a message
-- can only go into a channel of its own team.
create or replace function public.team_message_channel() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.reply_to is not null then
    select p.channel_id into new.channel_id from public.team_messages p where p.id = new.reply_to;
  end if;
  if new.channel_id is not null
     and not exists (select 1 from public.team_channels c where c.id = new.channel_id and c.team_id = new.team_id) then
    raise exception 'channel is not in this team' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.team_message_channel() from public, anon, authenticated;
create trigger team_messages_channel before insert on public.team_messages
  for each row execute function public.team_message_channel();

-- Channels appear, get renamed and disappear live for everyone in the team.
alter table public.team_channels replica identity full;
alter publication supabase_realtime add table public.team_channels;


-- ==============================================================================================
-- Clearing out unfinished email sign-ups
-- ==============================================================================================

create extension if not exists pg_cron;

-- Email sign-ups create a user row as soon as a code is requested. Anyone who
-- never enters the code (a made-up or someone else's address) is removed after
-- 24 hours. Apple and Google accounts arrive verified and are never touched.
create or replace function public.purge_unverified_email_signups()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from auth.users u
  where u.email_confirmed_at is null
    and u.last_sign_in_at is null
    and coalesce(u.raw_app_meta_data->>'provider', 'email') = 'email'
    and u.created_at < now() - interval '24 hours';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.purge_unverified_email_signups() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'purge-unverified-email-signups';
select cron.schedule('purge-unverified-email-signups', '17 * * * *', $$select public.purge_unverified_email_signups()$$);

-- ---------- Skills (upgrades/20261216_skills.sql) ----------

-- 2. A card an agent attaches to its message: for now an event the team can add to their calendars.
alter table public.team_messages add column if not exists card jsonb
  check (card is null or (jsonb_typeof(card) = 'object' and pg_column_size(card) <= 4000));
-- People post text and notes; only the server (agents) posts cards.
drop policy if exists "members post" on public.team_messages;
create policy "members post" on public.team_messages for insert to authenticated
  with check (author = (select auth.uid()) and agent is null and card is null and pinned_at is null
    and public.is_team_member(team_id) and public.team_reply_ok(team_id, reply_to));

-- 3. The team's skills: ones they made, and ones they added from the gallery (skills/ in the repo).
-- Tentey, Recap and Draft are always there and can't be replaced.
create table if not exists public.team_skills (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9-]{1,32}$' and slug not in ('tentey', 'recap', 'draft')),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  description text not null default '' check (char_length(description) <= 200),
  instructions text not null check (char_length(btrim(instructions)) between 1 and 4000),
  icon text not null default 'sparkles' check (icon ~ '^[a-z0-9-]{1,40}$'),
  places text[] not null default array['chat', 'notes'] check (cardinality(places) between 1 and 2 and places <@ array['chat', 'notes']),
  source text not null default 'custom' check (source in ('custom', 'gallery')),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (team_id, slug)
);
create index if not exists team_skills_team on public.team_skills (team_id, created_at);
alter table public.team_skills enable row level security;
drop policy if exists "members see skills" on public.team_skills;
create policy "members see skills" on public.team_skills for select to authenticated
  using (public.is_team_member(team_id));
drop policy if exists "members add skills" on public.team_skills;
create policy "members add skills" on public.team_skills for insert to authenticated
  with check (created_by = (select auth.uid()) and public.is_team_member(team_id));
drop policy if exists "maker or owner edits skills" on public.team_skills;
create policy "maker or owner edits skills" on public.team_skills for update to authenticated
  using (public.is_team_member(team_id) and (created_by = (select auth.uid()) or public.is_team_owner(team_id)))
  with check (public.is_team_member(team_id) and (created_by = (select auth.uid()) or public.is_team_owner(team_id)));
drop policy if exists "maker or owner removes skills" on public.team_skills;
create policy "maker or owner removes skills" on public.team_skills for delete to authenticated
  using (created_by = (select auth.uid()) or public.is_team_owner(team_id));
-- A skill stays in its team and keeps its maker; only what it is and does can change.
revoke update on public.team_skills from authenticated, anon;
grant update (name, description, instructions, icon, places, updated_at) on public.team_skills to authenticated;

alter table public.team_skills replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.team_skills;
exception when duplicate_object then null; end $$;

-- ---------- Direct messages (upgrades/20261217_dms.sql) ----------

alter table public.teams add column if not exists kind text not null default 'team';
alter table public.teams drop constraint if exists teams_kind_check;
alter table public.teams add constraint teams_kind_check check (kind in ('team', 'dm'));

-- Nobody can be added to a DM: it's always just the two of you.
drop policy if exists "owners add people" on public.team_members;
create policy "owners add people" on public.team_members for insert to authenticated
  with check (public.is_team_owner(team_id) and role = 'member'
    and not exists (select 1 from public.teams t where t.id = team_id and t.kind = 'dm'));

create or replace function public.start_dm(other uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  t uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if other is null or other = me then raise exception 'Pick someone else to message'; end if;
  if not exists (select 1 from public.profiles p where p.id = other) then raise exception 'No one has that username'; end if;
  if exists (select 1 from public.user_blocks b where (b.blocker = me and b.blocked = other) or (b.blocker = other and b.blocked = me)) then
    raise exception 'You can’t message them';
  end if;
  select m.team_id into t
  from public.team_members m
  join public.teams tm on tm.id = m.team_id and tm.kind = 'dm'
  where m.user_id = me and exists (select 1 from public.team_members o where o.team_id = m.team_id and o.user_id = other)
  limit 1;
  if t is not null then return t; end if;
  -- The insert trigger makes you its owner; the other person joins as a member.
  insert into public.teams (name, kind, created_by) values ('Direct message', 'dm', me) returning id into t;
  insert into public.team_members (team_id, user_id, role) values (t, other, 'member');
  return t;
end;
$$;
revoke all on function public.start_dm(uuid) from public, anon;
grant execute on function public.start_dm(uuid) to authenticated;

-- A chat stays what it was made as: a DM can't become a team (and pick up more people), or the reverse.
create or replace function public.keep_team_kind() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind is distinct from old.kind then raise exception 'A chat''s kind can''t change'; end if;
  return new;
end;
$$;
revoke all on function public.keep_team_kind() from public, anon, authenticated;
drop trigger if exists teams_keep_kind on public.teams;
create trigger teams_keep_kind before update on public.teams for each row execute function public.keep_team_kind();

-- DMs stay between two people, blocking stops them, and chat lists see every chat's last message.
-- Safe to run more than once.

-- 1. No invite links into a DM, and never a third member, however they'd get in.
create or replace function public.dm_full_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.teams t where t.id = new.team_id and t.kind = 'dm')
     and (select count(*) from public.team_members m where m.team_id = new.team_id) >= 2 then
    raise exception 'A direct message is just the two of you' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.dm_full_guard() from public, anon, authenticated;
drop trigger if exists team_members_dm_full on public.team_members;
create trigger team_members_dm_full before insert on public.team_members for each row execute function public.dm_full_guard();

create or replace function public.team_invite_code(t uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.is_team_member(t) then raise exception 'not in this team' using errcode = '42501'; end if;
  if exists (select 1 from public.teams where id = t and kind = 'dm') then raise exception 'Direct messages don''t have invite links' using errcode = '42501'; end if;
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
  if exists (select 1 from public.teams where id = t and kind = 'dm') then raise exception 'Direct messages don''t have invite links' using errcode = '42501'; end if;
  c := translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/=', 'xyz');
  update public.teams set invite_code = c where id = t;
  return c;
end $$;

create or replace function public.team_invite_preview(code text) returns table (id uuid, name text, members integer)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, (select count(*)::integer from public.team_members m where m.team_id = t.id)
  from public.teams t where t.invite_code = code and t.kind = 'team';
$$;

create or replace function public.join_team(code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  if (select auth.uid()) is null then raise exception 'sign in first' using errcode = '42501'; end if;
  select id into t from public.teams where invite_code = code and kind = 'team';
  if t is null then raise exception 'this invite link is no longer valid' using errcode = 'P0002'; end if;
  insert into public.team_members (team_id, user_id, role) values (t, (select auth.uid()), 'member') on conflict do nothing;
  return t;
end $$;
-- Any code a DM picked up before this is switched off.
update public.teams set invite_code = null where kind = 'dm' and invite_code is not null;

-- 2. Blocking someone ends your DM with them: neither of you can post in it.
create or replace function public.dm_blocked(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.teams tm
    join public.team_members a on a.team_id = tm.id
    join public.team_members b on b.team_id = tm.id and b.user_id <> a.user_id
    join public.user_blocks x on x.blocker = a.user_id and x.blocked = b.user_id
    where tm.id = t and tm.kind = 'dm'
  );
$$;
revoke all on function public.dm_blocked(uuid) from public, anon;
grant execute on function public.dm_blocked(uuid) to authenticated;

drop policy if exists "members post" on public.team_messages;
create policy "members post" on public.team_messages for insert to authenticated
  with check (author = (select auth.uid()) and agent is null and card is null and pinned_at is null
    and public.is_team_member(team_id) and public.team_reply_ok(team_id, reply_to)
    and not public.dm_blocked(team_id));

-- 3. Two people tapping "Message" at the same moment still get one DM.
create or replace function public.start_dm(other uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  t uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if other is null or other = me then raise exception 'Pick someone else to message'; end if;
  if not exists (select 1 from public.profiles p where p.id = other) then raise exception 'No one has that username'; end if;
  if exists (select 1 from public.user_blocks b where (b.blocker = me and b.blocked = other) or (b.blocker = other and b.blocked = me)) then
    raise exception 'You can’t message them';
  end if;
  perform pg_advisory_xact_lock(hashtext(least(me, other)::text || greatest(me, other)::text));
  select m.team_id into t
  from public.team_members m
  join public.teams tm on tm.id = m.team_id and tm.kind = 'dm'
  where m.user_id = me and exists (select 1 from public.team_members o where o.team_id = m.team_id and o.user_id = other)
  order by tm.created_at
  limit 1;
  if t is not null then return t; end if;
  insert into public.teams (name, kind, created_by) values ('Direct message', 'dm', me) returning id into t;
  insert into public.team_members (team_id, user_id, role) values (t, other, 'member');
  return t;
end;
$$;
revoke all on function public.start_dm(uuid) from public, anon;
grant execute on function public.start_dm(uuid) to authenticated;

-- 4. The last message in each of your chats, one per chat, leaving out people you've blocked.
-- Runs as you, so it only sees chats you're in.
create or replace function public.latest_messages(ids uuid[]) returns table (team_id uuid, body text, note_title text, created_at timestamptz, author uuid, agent text, members integer, notes integer)
language sql stable security invoker set search_path = '' as $$
  select distinct on (m.team_id) m.team_id, m.body, m.note ->> 'title', m.created_at, m.author, m.agent,
    (select count(*)::integer from public.team_members x where x.team_id = m.team_id),
    (select count(*)::integer from public.team_messages n where n.team_id = m.team_id and n.note is not null)
  from public.team_messages m
  where m.team_id = any (ids) and m.reply_to is null
    and not exists (select 1 from public.user_blocks b where b.blocker = (select auth.uid()) and b.blocked = m.author)
  order by m.team_id, m.created_at desc;
$$;
revoke all on function public.latest_messages(uuid[]) from public, anon;
grant execute on function public.latest_messages(uuid[]) to authenticated;

-- Find a time: look up someone's @username and see when you're both free.
-- Only start and end times are ever stored or shared: never titles, places, notes or who's invited.
-- Off until each person turns it on, and they pick who can look: people they chat with, or anyone.
-- Safe to run more than once.

create table if not exists public.free_busy (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- off: no one. chats: people you share a team or a direct message with. anyone: anyone with your @username.
  share text not null default 'off' check (share in ('off', 'chats', 'anyone')),
  -- When you're busy over the next two weeks, merged, as [[start ms, end ms], ...]. Nothing else.
  busy jsonb not null default '[]'::jsonb check (jsonb_typeof(busy) = 'array' and jsonb_array_length(busy) <= 500),
  -- Your time zone (e.g. America/New_York), so others see times inside your working day.
  tz text check (tz is null or length(tz) <= 64),
  updated_at timestamptz not null default now()
);
alter table public.free_busy enable row level security;

-- Your own row only. Everyone else goes through free_busy_of(), which checks who you share with.
drop policy if exists "you read your own free busy" on public.free_busy;
create policy "you read your own free busy" on public.free_busy for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "you add your own free busy" on public.free_busy;
create policy "you add your own free busy" on public.free_busy for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "you change your own free busy" on public.free_busy;
create policy "you change your own free busy" on public.free_busy for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "you remove your own free busy" on public.free_busy;
create policy "you remove your own free busy" on public.free_busy for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.free_busy from anon;

-- The server keeps the time, so "as of" is always true. Turning it off wipes what was shared.
create or replace function public.free_busy_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.share = 'off' then new.busy := '[]'::jsonb; end if;
  return new;
end $$;
revoke all on function public.free_busy_touch() from public, anon, authenticated;
drop trigger if exists free_busy_touch on public.free_busy;
create trigger free_busy_touch before insert or update on public.free_busy for each row execute function public.free_busy_touch();

-- Someone's busy times between two moments, if they share them with you.
-- Returns { id, username, name, shared, tz?, updated_at?, busy? }. shared is false when they haven't
-- turned it on for you (or one of you blocked the other): nothing else about them is given out.
create or replace function public.free_busy_of(p_username text, p_from timestamptz default now(), p_to timestamptz default now() + interval '14 days')
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  them record;
  fb record;
  ok boolean := false;
  f bigint;
  t bigint;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select p.id, p.username, p.name into them from public.profiles p where p.username = lower(btrim(ltrim(btrim(coalesce(p_username, '')), '@')));
  if not found then raise exception 'No one has that username' using errcode = 'P0002'; end if;

  select b.share, b.busy, b.tz, b.updated_at into fb from public.free_busy b where b.user_id = them.id;
  if found and fb.share <> 'off' then
    if them.id = me or fb.share = 'anyone' then
      ok := true;
    else
      ok := exists (
        select 1 from public.team_members a
        join public.team_members b on b.team_id = a.team_id
        where a.user_id = me and b.user_id = them.id
      );
    end if;
  end if;
  if ok and them.id <> me and exists (
    select 1 from public.user_blocks x
    where (x.blocker = me and x.blocked = them.id) or (x.blocker = them.id and x.blocked = me)
  ) then
    ok := false;
  end if;

  if not ok then
    return jsonb_build_object('id', them.id, 'username', them.username, 'name', them.name, 'shared', false);
  end if;

  -- At most a day back and a month ahead.
  f := (extract(epoch from greatest(coalesce(p_from, now()), now() - interval '1 day')) * 1000)::bigint;
  t := (extract(epoch from least(coalesce(p_to, now() + interval '14 days'), now() + interval '31 days')) * 1000)::bigint;
  return jsonb_build_object(
    'id', them.id, 'username', them.username, 'name', them.name, 'shared', true,
    'tz', fb.tz, 'updated_at', fb.updated_at,
    'busy', coalesce((
      select jsonb_agg(jsonb_build_array(greatest(((e->>0)::numeric)::bigint, f), least(((e->>1)::numeric)::bigint, t)) order by ((e->>0)::numeric)::bigint)
      from jsonb_array_elements(fb.busy) e
      where jsonb_typeof(e) = 'array' and jsonb_typeof(e->0) = 'number' and jsonb_typeof(e->1) = 'number'
        and ((e->>1)::numeric)::bigint > f and ((e->>0)::numeric)::bigint < t
    ), '[]'::jsonb)
  );
end $$;
revoke all on function public.free_busy_of(text, timestamptz, timestamptz) from public, anon;
grant execute on function public.free_busy_of(text, timestamptz, timestamptz) to authenticated;

-- Pre-launch: who hears about reports, a daily cap on AI use, and one tightened permission.

-- ---------- reports reach a person ----------
-- People who get a push when someone reports a message (App Store Guideline 1.2: act on reports
-- within 24 hours). Server only: no policies, so the app can't read or change it.
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;

-- ---------- daily cap on AI use ----------
-- Counted by the server (service role) on every AI call, so one account or a script can't run up
-- the AI bill. The caps are far above normal use; the app can read its own row.
create table if not exists public.daily_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('notes', 'ask', 'transcribe', 'day')),
  used integer not null default 0,
  primary key (user_id, day, kind)
);
alter table public.daily_usage enable row level security;
create policy "read own daily usage" on public.daily_usage for select to authenticated using (user_id = (select auth.uid()));

-- Uses one of today's (UTC) `kind` calls if any are left. Returns whether it was allowed. Atomic.
create or replace function public.use_daily(p_user uuid, p_kind text, p_cap integer) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare d date := (now() at time zone 'utc')::date; n integer;
begin
  insert into public.daily_usage (user_id, day, kind, used) values (p_user, d, p_kind, 0)
  on conflict (user_id, day, kind) do nothing;
  update public.daily_usage set used = used + 1
   where user_id = p_user and day = d and kind = p_kind and used < p_cap
  returning used into n;
  -- Keep the table small: rows older than a week are no longer needed.
  if random() < 0.01 then delete from public.daily_usage where day < d - 7; end if;
  return n is not null;
end;
$$;
revoke all on function public.use_daily(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.use_daily(uuid, text, integer) to service_role;

-- ---------- tighten ----------
-- A trigger function: it runs on insert into teams and never needs to be called through the API.
revoke execute on function public.add_team_owner() from public, anon, authenticated;

-- ==============================================================================================
-- Message requests, spam limits and a light filter (upgrades/20261223_message_requests.sql)
-- ==============================================================================================

-- Message requests and spam limits. Safe to run more than once.
--
-- Someone you don't already share a team with can't just appear in your chats: a DM from them, or
-- being added to their team, arrives as a request you accept, delete, or block. Until you accept,
-- they can send up to 3 messages and you get one notification. Deleting a request stops them asking
-- again for 30 days. Nobody can send more than 30 new requests a day, or post more than 20 messages
-- a minute.

-- ---------- who's waiting ----------
alter table public.team_members add column if not exists accepted boolean not null default true;
alter table public.team_members add column if not exists invited_by uuid references auth.users (id) on delete set null;
create index if not exists team_members_requests on public.team_members (invited_by, joined_at desc) where not accepted;

-- Requests someone deleted: the asker can't ask them again for 30 days.
create table if not exists public.declined_requests (
  decliner uuid not null references auth.users (id) on delete cascade,
  asker uuid not null references auth.users (id) on delete cascade,
  declined_at timestamptz not null default now(),
  primary key (decliner, asker)
);
alter table public.declined_requests enable row level security;
revoke all on public.declined_requests from anon, authenticated;

-- In a team that has been accepted (not a request), with both of you in it.
create or replace function public.share_a_team(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.team_members x
    join public.team_members y on y.team_id = x.team_id and y.user_id = b and y.accepted
    join public.teams t on t.id = x.team_id and t.kind = 'team'
    where x.user_id = a and x.accepted
  );
$$;
revoke all on function public.share_a_team(uuid, uuid) from public, anon, authenticated;

-- You in this chat, and accepted (not a request you haven't answered).
create or replace function public.is_active_member(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.team_members m where m.team_id = t and m.user_id = (select auth.uid()) and m.accepted);
$$;
revoke all on function public.is_active_member(uuid) from public, anon;
grant execute on function public.is_active_member(uuid) to authenticated;

-- Anyone put into a chat by someone else (a DM, or an owner adding them by @username) is a request,
-- unless the two already share a team. Joining with an invite link is your own choice, so it isn't.
create or replace function public.member_request_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null or new.user_id = me then return new; end if;
  if exists (select 1 from public.declined_requests d where d.decliner = new.user_id and d.asker = me and d.declined_at > now() - interval '30 days')
     or exists (select 1 from public.user_blocks b where b.blocker = new.user_id and b.blocked = me) then
    raise exception 'You can’t add them right now' using errcode = '42501';
  end if;
  new.invited_by := me;
  new.accepted := public.share_a_team(me, new.user_id);
  if not new.accepted and (select count(*) from public.team_members m where m.invited_by = me and not m.accepted and m.joined_at > now() - interval '1 day') >= 30 then
    raise exception 'You’ve sent a lot of requests today. Try again tomorrow.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.member_request_guard() from public, anon, authenticated;
drop trigger if exists team_members_request on public.team_members;
create trigger team_members_request before insert on public.team_members for each row execute function public.member_request_guard();

-- Nobody changes whether a request was accepted except through accept_request.
create or replace function public.member_accept_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.accepted is distinct from old.accepted and current_setting('tentey.accepting', true) is distinct from 'on' then
    new.accepted := old.accepted;
  end if;
  new.invited_by := old.invited_by;
  return new;
end $$;
revoke all on function public.member_accept_guard() from public, anon, authenticated;
drop trigger if exists team_members_accept on public.team_members;
create trigger team_members_accept before update on public.team_members for each row execute function public.member_accept_guard();

create or replace function public.accept_request(t uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('tentey.accepting', 'on', true);
  update public.team_members set accepted = true where team_id = t and user_id = (select auth.uid());
  perform set_config('tentey.accepting', 'off', true);
end $$;
revoke all on function public.accept_request(uuid) from public, anon;
grant execute on function public.accept_request(uuid) to authenticated;

-- Deletes a request: you leave (a DM you never accepted goes away for both of you), and whoever
-- asked can't ask again for 30 days.
create or replace function public.decline_request(t uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); who uuid; k text;
begin
  select m.invited_by into who from public.team_members m where m.team_id = t and m.user_id = me and not m.accepted;
  if not found then raise exception 'No request to delete' using errcode = 'P0002'; end if;
  if who is not null then
    insert into public.declined_requests as d (decliner, asker) values (me, who)
    on conflict on constraint declined_requests_pkey do update set declined_at = now();
  end if;
  select tm.kind into k from public.teams tm where tm.id = t;
  if k = 'dm' then delete from public.teams tm where tm.id = t;
  else delete from public.team_members m where m.team_id = t and m.user_id = me;
  end if;
end $$;
revoke all on function public.decline_request(uuid) from public, anon;
grant execute on function public.decline_request(uuid) to authenticated;

-- start_dm: also refuses if they deleted your request in the last 30 days. (The request itself
-- comes from member_request_guard when the other person is added.)
create or replace function public.start_dm(other uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  t uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if other is null or other = me then raise exception 'Pick someone else to message'; end if;
  if not exists (select 1 from public.profiles p where p.id = other) then raise exception 'No one has that username'; end if;
  if exists (select 1 from public.user_blocks b where (b.blocker = me and b.blocked = other) or (b.blocker = other and b.blocked = me))
     or exists (select 1 from public.declined_requests d where d.decliner = other and d.asker = me and d.declined_at > now() - interval '30 days') then
    raise exception 'You can’t message them';
  end if;
  perform pg_advisory_xact_lock(hashtext(least(me, other)::text || greatest(me, other)::text));
  select m.team_id into t
  from public.team_members m
  join public.teams tm on tm.id = m.team_id and tm.kind = 'dm'
  where m.user_id = me and exists (select 1 from public.team_members o where o.team_id = m.team_id and o.user_id = other)
  order by tm.created_at
  limit 1;
  if t is not null then return t; end if;
  insert into public.teams (name, kind, created_by) values ('Direct message', 'dm', me) returning id into t;
  insert into public.team_members (team_id, user_id, role) values (t, other, 'member');
  return t;
end;
$$;
revoke all on function public.start_dm(uuid) from public, anon;
grant execute on function public.start_dm(uuid) to authenticated;

-- ---------- posting ----------
-- A task card (what, who, by when) is the one card a person may post: a title of 1 to 200
-- characters, nobody or someone in this chat, no date or a real YYYY-MM-DD one, no other keys.
create or replace function public.task_card_ok(t uuid, c jsonb) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if c is null or jsonb_typeof(c) <> 'object' or c->>'type' is distinct from 'task' then return false; end if;
  if c - array['type', 'title', 'assignee', 'due'] <> '{}'::jsonb then return false; end if;
  if jsonb_typeof(c->'title') is distinct from 'string' or length(btrim(c->>'title')) not between 1 and 200 then return false; end if;
  if c ? 'assignee' and jsonb_typeof(c->'assignee') <> 'null' then
    if jsonb_typeof(c->'assignee') <> 'string' then return false; end if;
    if not exists (select 1 from public.team_members m where m.team_id = t and m.user_id = (c->>'assignee')::uuid) then return false; end if;
  end if;
  if c ? 'due' and jsonb_typeof(c->'due') <> 'null' then
    if jsonb_typeof(c->'due') <> 'string' or (c->>'due') !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
    if to_char((c->>'due')::date, 'YYYY-MM-DD') <> c->>'due' then return false; end if;
  end if;
  return true;
exception when others then
  return false;
end;
$$;
revoke all on function public.task_card_ok(uuid, jsonb) from public, anon;
grant execute on function public.task_card_ok(uuid, jsonb) to authenticated;

-- Only accepted members post: answer a request before you reply in it. People post text, notes and
-- task cards; any other card is the server's (agents).
drop policy if exists "members post" on public.team_messages;
create policy "members post" on public.team_messages for insert to authenticated
  with check (author = (select auth.uid()) and agent is null and pinned_at is null
    and (card is null or public.task_card_ok(team_id, card))
    and public.is_active_member(team_id) and public.team_reply_ok(team_id, reply_to)
    and not public.dm_blocked(team_id));

create index if not exists team_messages_author_created on public.team_messages (author, created_at desc) where author is not null;

-- No more than 20 messages a minute from one person, and no more than 3 into a DM that's still a
-- request.
create or replace function public.message_spam_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.author is null then return new; end if;
  if (select count(*) from public.team_messages m where m.author = new.author and m.created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You’re sending messages very fast. Wait a moment.' using errcode = '42501';
  end if;
  if exists (select 1 from public.team_members o join public.teams t on t.id = o.team_id and t.kind = 'dm'
             where o.team_id = new.team_id and o.user_id <> new.author and not o.accepted)
     and (select count(*) from public.team_messages m where m.team_id = new.team_id and m.author = new.author) >= 3 then
    raise exception 'They haven’t accepted your request yet.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.message_spam_guard() from public, anon, authenticated;
drop trigger if exists team_messages_spam on public.team_messages;
create trigger team_messages_spam before insert on public.team_messages for each row execute function public.message_spam_guard();

-- ---------- a light filter (App Store Guideline 1.2) ----------
-- Messages with a blocked term (slurs and the like) aren't posted. The list lives only in the
-- database, not in this public repo: add terms with the service role, one row each. Matching is
-- whole-word and ignores case. Kept short on purpose: Tentey isn't heavily moderated; reports,
-- blocks and message requests do most of the work.
create table if not exists public.blocked_terms (term text primary key check (char_length(term) between 2 and 60));
alter table public.blocked_terms enable row level security;
revoke all on public.blocked_terms from anon, authenticated;

create or replace function public.message_filter_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.author is null or coalesce(new.body, '') = '' then return new; end if;
  if exists (select 1 from public.blocked_terms b where new.body ~* ('(^|[^[:alnum:]])' || b.term || '($|[^[:alnum:]])')) then
    raise exception 'That message breaks Tentey’s rules, so it wasn’t sent.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.message_filter_guard() from public, anon, authenticated;
drop trigger if exists team_messages_filter on public.team_messages;
create trigger team_messages_filter before insert or update of body on public.team_messages for each row execute function public.message_filter_guard();

-- Photos and PDFs in chats. Safe to run more than once.
--
-- A message can carry up to 10 files. The files live in a private storage bucket, `chat-files`,
-- one folder per chat (`<team id>/<random>.<ext>`), and only the people in that chat can read
-- them: the apps ask for a short-lived signed link to show one. The message keeps a small list
-- describing them (kind, where, name, size, and a photo's size or a PDF's page count and a
-- picture of its first page), so a chat
-- can lay out its thumbnails before they load and the chat list can say "Sent a photo".

-- ---------- the message ----------
alter table public.team_messages add column if not exists attachments jsonb;

-- A message needs words, a note or a file. (The original check only knew words and notes.)
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.team_messages'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%char_length(body) > 0%'
      and pg_get_constraintdef(oid) ilike '%note IS NOT NULL%'
      and pg_get_constraintdef(oid) not ilike '%attachments%'
  loop
    execute format('alter table public.team_messages drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.team_messages drop constraint if exists team_messages_has_content;
alter table public.team_messages add constraint team_messages_has_content
  check (char_length(body) > 0 or note is not null or attachments is not null);

-- A file in the bucket that the person sending the message put there themselves (an agent posting
-- through the server has no signed-in person, and its uploads have no owner).
create or replace function public.chat_file_ours(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from storage.objects o
    where o.bucket_id = 'chat-files' and o.name = object_name
      and ((select auth.uid()) is null or o.owner_id = (select auth.uid())::text)
  );
$$;
revoke all on function public.chat_file_ours(text) from public, anon, authenticated;

-- Each file must be one the sender's chat holds: the right shape, in this chat's folder, already
-- uploaded by them. People can't point a message at another chat's files, or at someone else's.
create or replace function public.message_attachments_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a jsonb;
begin
  if new.attachments is null then return new; end if;
  if jsonb_typeof(new.attachments) <> 'array' or jsonb_array_length(new.attachments) not between 1 and 10 then
    raise exception 'Send up to 10 files at a time.' using errcode = '22023';
  end if;
  for a in select value from jsonb_array_elements(new.attachments) loop
    if jsonb_typeof(a) <> 'object'
       or coalesce(a ->> 'kind', '') not in ('image', 'pdf')
       or coalesce(a ->> 'path', '') !~ ('^' || new.team_id::text || '/[A-Za-z0-9_-]{8,64}\.(jpg|png|gif|webp|pdf)$')
       or ((a ->> 'kind') = 'pdf') <> ((a ->> 'path') like '%.pdf')
       or char_length(coalesce(a ->> 'name', '')) not between 1 and 200
       or coalesce(a ->> 'size', '') !~ '^[0-9]{1,9}$'
       or exists (select 1 from jsonb_each(a) f where f.key in ('width', 'height', 'pages') and f.value::text !~ '^[0-9]{1,6}$')
       or not public.chat_file_ours(a ->> 'path')
       -- A PDF can bring a picture of its first page, a JPEG next to it in the same folder.
       or (a ? 'thumb' and (
            (a ->> 'kind') <> 'pdf'
            or coalesce(a ->> 'thumb', '') !~ ('^' || new.team_id::text || '/[A-Za-z0-9_-]{8,64}\.jpg$')
            or not public.chat_file_ours(a ->> 'thumb')))
    then
      raise exception 'That file isn’t one Tentey can send.' using errcode = '22023';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.message_attachments_guard() from public, anon, authenticated;
drop trigger if exists team_messages_attachments on public.team_messages;
create trigger team_messages_attachments before insert or update of attachments on public.team_messages
  for each row execute function public.message_attachments_guard();

-- ---------- the files ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-files', 'chat-files', false, 26214400, array['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- The chat a file belongs to: its first folder, when that is a chat id.
create or replace function public.chat_file_team(object_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case
    when split_part(object_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(object_name, '/', 1)::uuid
  end;
$$;
revoke all on function public.chat_file_team(text) from public, anon;
grant execute on function public.chat_file_team(text) to authenticated;

-- Everyone in the chat reads its files (someone with a request they haven't answered too, as they
-- can read its messages). Only accepted members add files, not into a DM with a block, and nobody
-- replaces one. You can delete your own (the apps do when you delete the message).
drop policy if exists "chat members read chat files" on storage.objects;
create policy "chat members read chat files" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and public.is_team_member(public.chat_file_team(name)));

drop policy if exists "chat members add chat files" on storage.objects;
create policy "chat members add chat files" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-files'
    and public.is_active_member(public.chat_file_team(name))
    and not public.dm_blocked(public.chat_file_team(name))
  );

drop policy if exists "you delete your chat files" on storage.objects;
create policy "you delete your chat files" on storage.objects for delete to authenticated
  using (bucket_id = 'chat-files' and owner_id = (select auth.uid())::text);

-- ---------- the chat list ----------
-- The last message in each chat now says whether it carried files, for "Sent a photo".
drop function if exists public.latest_messages(uuid[]);
create function public.latest_messages(ids uuid[]) returns table (team_id uuid, body text, note_title text, created_at timestamptz, author uuid, agent text, members integer, notes integer, attachments jsonb)
language sql stable security invoker set search_path = '' as $$
  select distinct on (m.team_id) m.team_id, m.body, m.note ->> 'title', m.created_at, m.author, m.agent,
    (select count(*)::integer from public.team_members x where x.team_id = m.team_id),
    (select count(*)::integer from public.team_messages n where n.team_id = m.team_id and n.note is not null),
    m.attachments
  from public.team_messages m
  where m.team_id = any (ids) and m.reply_to is null
    and not exists (select 1 from public.user_blocks b where b.blocker = (select auth.uid()) and b.blocked = m.author)
  order by m.team_id, m.created_at desc;
$$;
revoke all on function public.latest_messages(uuid[]) from public, anon;
grant execute on function public.latest_messages(uuid[]) to authenticated;

-- ========== Live team docs (upgrades/20261226_live_docs.sql) ==========
--
-- Sharing a note or a sheet into a team makes it one live document that everyone in the team edits
-- together, on the desktop and the iPhone, with each person's cursor in their own colour.
--
-- How it fits together:
-- - team_docs: one row per live doc, kept small (kind, title, who made it). Its `channel_key` is part
--   of the name of the doc's live channel.
-- - team_doc_updates: the doc's content, as Yjs updates (base64), oldest first. A client opening the
--   doc reads every row and merges them; once there are many, a client folds them into one row with
--   team_doc_compact. Yjs updates can be applied twice and in any order, so a doc is always the
--   merge of its rows, and edits made offline catch up when they're written.
-- - Keystrokes and cursors travel over a private Realtime channel, `doc:<id>:<channel_key>`. Only
--   accepted members of the doc's team may join it (policies on realtime.messages below).
-- - Leaving a team, or being removed, gives every doc of that team a new channel_key. Whoever left
--   can no longer read the doc's rows or its new key, so they stop seeing edits at once, even on a
--   channel they had already joined. The members still in the team get the new key from Realtime
--   (team_docs is in the publication) and move to the new channel.
-- - The chat card stays an ordinary team_messages row: `note` holds the snapshot older apps show,
--   plus `doc` (this table's id) and `docKind`, which newer apps open live.

-- ---------- the docs ----------
create table if not exists public.team_docs (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  kind text not null check (kind in ('page', 'sheet')),
  title text not null default '' check (char_length(title) <= 300),
  -- What it was made from (a doc or note id on the sharer's device), so sharing it again reuses it.
  source text check (source is null or char_length(source) between 1 and 128),
  channel_key text not null default encode(extensions.gen_random_bytes(12), 'hex') check (channel_key ~ '^[0-9a-f]{24}$'),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, team_id)
);
create index if not exists team_docs_team on public.team_docs (team_id, updated_at desc);
create unique index if not exists team_docs_source on public.team_docs (team_id, created_by, source) where source is not null;

create table if not exists public.team_doc_updates (
  seq bigint generated always as identity primary key,
  doc_id uuid not null,
  team_id uuid not null,
  -- One Yjs update, base64. People write up to ~1.5 MB at a time; a folded doc can be bigger.
  data text not null check (char_length(data) between 4 and 40000000 and data ~ '^[A-Za-z0-9+/]+=*$'),
  author uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (doc_id, team_id) references public.team_docs (id, team_id) on delete cascade
);
create index if not exists team_doc_updates_doc on public.team_doc_updates (doc_id, seq);
create index if not exists team_doc_updates_author on public.team_doc_updates (author, created_at desc) where author is not null;

-- ---------- who can do what ----------
alter table public.team_docs enable row level security;
alter table public.team_doc_updates enable row level security;

drop policy if exists "members read team docs" on public.team_docs;
create policy "members read team docs" on public.team_docs for select to authenticated
  using (public.is_active_member(team_id));
drop policy if exists "members make team docs" on public.team_docs;
create policy "members make team docs" on public.team_docs for insert to authenticated
  with check (created_by = (select auth.uid()) and public.is_active_member(team_id) and not public.dm_blocked(team_id));
drop policy if exists "members rename team docs" on public.team_docs;
create policy "members rename team docs" on public.team_docs for update to authenticated
  using (public.is_active_member(team_id)) with check (public.is_active_member(team_id));
drop policy if exists "makers and owners delete team docs" on public.team_docs;
create policy "makers and owners delete team docs" on public.team_docs for delete to authenticated
  using (public.is_active_member(team_id) and (created_by = (select auth.uid()) or public.is_team_owner(team_id)));

-- People choose only these columns; the key, the maker and the dates are the database's.
revoke insert, update on public.team_docs from anon, authenticated;
grant insert (id, team_id, kind, title, source) on public.team_docs to authenticated;
grant update (title) on public.team_docs to authenticated;

drop policy if exists "members read doc edits" on public.team_doc_updates;
create policy "members read doc edits" on public.team_doc_updates for select to authenticated
  using (public.is_active_member(team_id));
drop policy if exists "members write doc edits" on public.team_doc_updates;
create policy "members write doc edits" on public.team_doc_updates for insert to authenticated
  with check (author = (select auth.uid()) and char_length(data) <= 2000000
    and public.is_active_member(team_id) and not public.dm_blocked(team_id));
-- No update or delete: edits are only ever added, and folded by team_doc_compact.
revoke update, delete on public.team_doc_updates from anon, authenticated;
revoke insert on public.team_doc_updates from anon, authenticated;
grant insert (doc_id, team_id, data) on public.team_doc_updates to authenticated;

-- A new doc gets a fresh key and its maker; a doc's title changes, nothing else does.
create or replace function public.team_docs_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.channel_key := encode(extensions.gen_random_bytes(12), 'hex');
    new.created_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.team_docs_guard() from public, anon, authenticated;
drop trigger if exists team_docs_guard on public.team_docs;
create trigger team_docs_guard before insert or update on public.team_docs for each row execute function public.team_docs_guard();

-- Edits: at most 600 writes a minute from one person (apps write about one a second while typing),
-- and the doc's "edited" time moves, at most once a minute so the list doesn't churn.
create or replace function public.team_doc_updates_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.author is not null and (select count(*) from public.team_doc_updates u
       where u.author = new.author and u.created_at > now() - interval '1 minute') >= 600 then
    raise exception 'You’re editing very fast. Wait a moment.' using errcode = '42501';
  end if;
  update public.team_docs d set updated_at = now() where d.id = new.doc_id and d.updated_at < now() - interval '1 minute';
  return new;
end $$;
revoke all on function public.team_doc_updates_guard() from public, anon, authenticated;
drop trigger if exists team_doc_updates_guard on public.team_doc_updates;
create trigger team_doc_updates_guard before insert on public.team_doc_updates for each row execute function public.team_doc_updates_guard();

-- Someone leaves a team or is removed: its docs move to a new channel they don't know.
create or replace function public.team_docs_rekey() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.team_docs d set channel_key = encode(extensions.gen_random_bytes(12), 'hex') where d.team_id = old.team_id;
  return null;
end $$;
revoke all on function public.team_docs_rekey() from public, anon, authenticated;
drop trigger if exists team_members_rekey_docs on public.team_members;
create trigger team_members_rekey_docs after delete on public.team_members for each row execute function public.team_docs_rekey();

-- ---------- making and folding ----------
-- Makes a live doc in a team from its first content (one Yjs update), or returns the one already
-- made from the same source by you in that team. Runs as the caller, so the policies above apply.
create or replace function public.team_doc_create(p_team uuid, p_kind text, p_title text, p_state text, p_source text default null)
returns uuid
language plpgsql set search_path = '' as $$
declare d uuid;
begin
  if p_source is not null then
    select id into d from public.team_docs where team_id = p_team and created_by = (select auth.uid()) and source = p_source;
    if d is not null then return d; end if;
  end if;
  insert into public.team_docs (team_id, kind, title, source) values (p_team, p_kind, left(coalesce(p_title, ''), 300), p_source)
  returning id into d;
  insert into public.team_doc_updates (doc_id, team_id, data) values (d, p_team, p_state);
  return d;
end $$;
revoke all on function public.team_doc_create(uuid, text, text, text, text) from public, anon;
grant execute on function public.team_doc_create(uuid, text, text, text, text) to authenticated;

-- Folds a doc's edits into one row. The caller has read every row up to p_upto and merged them into
-- p_state. Rows written in the last 10 seconds stay (one could still have been committing while the
-- caller read), which only means a little overlap until the next fold. Returns false if there was
-- nothing to fold.
create or replace function public.team_doc_compact(p_doc uuid, p_state text, p_upto bigint)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare t uuid; n integer;
begin
  select d.team_id into t from public.team_docs d where d.id = p_doc for update;
  if t is null or not public.is_active_member(t) then raise exception 'Not your doc' using errcode = '42501'; end if;
  if p_state is null or char_length(p_state) > 40000000 or p_state !~ '^[A-Za-z0-9+/]+=*$' then
    raise exception 'Bad doc state' using errcode = '22023';
  end if;
  select count(*) into n from public.team_doc_updates u where u.doc_id = p_doc and u.seq <= p_upto and u.created_at < now() - interval '10 seconds';
  if n < 2 then return false; end if;
  delete from public.team_doc_updates u where u.doc_id = p_doc and u.seq <= p_upto and u.created_at < now() - interval '10 seconds';
  insert into public.team_doc_updates (doc_id, team_id, data, author) values (p_doc, t, p_state, null);
  return true;
end $$;
revoke all on function public.team_doc_compact(uuid, text, bigint) from public, anon;
grant execute on function public.team_doc_compact(uuid, text, bigint) to authenticated;

-- ---------- the live channel ----------
-- Whether the signed-in person may use a doc channel: the topic names a doc and its current key,
-- and they're an accepted member of its team.
create or replace function public.team_doc_topic_ok(p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p_topic ~ '^doc:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{24}$' then
    exists (select 1 from public.team_docs d
      where d.id = split_part(p_topic, ':', 2)::uuid and d.channel_key = split_part(p_topic, ':', 3)
        and public.is_active_member(d.team_id))
  else false end;
$$;
revoke all on function public.team_doc_topic_ok(text) from public, anon;
grant execute on function public.team_doc_topic_ok(text) to authenticated;

-- Private channels only (`config: { private: true }`); public channels aren't affected.
drop policy if exists "team doc channels: members listen" on realtime.messages;
create policy "team doc channels: members listen" on realtime.messages for select to authenticated
  using (realtime.messages.extension in ('broadcast', 'presence') and public.team_doc_topic_ok((select realtime.topic())));
drop policy if exists "team doc channels: members send" on realtime.messages;
create policy "team doc channels: members send" on realtime.messages for insert to authenticated
  with check (realtime.messages.extension in ('broadcast', 'presence') and public.team_doc_topic_ok((select realtime.topic())));

-- New docs and new keys reach the apps (rows are small: the content lives in team_doc_updates).
do $$
begin
  alter publication supabase_realtime add table public.team_docs;
exception when duplicate_object then null;
end $$;
