-- Live team docs. Safe to run more than once.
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
