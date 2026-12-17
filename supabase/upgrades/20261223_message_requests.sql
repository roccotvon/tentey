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
-- Only accepted members post: answer a request before you reply in it.
drop policy if exists "members post" on public.team_messages;
create policy "members post" on public.team_messages for insert to authenticated
  with check (author = (select auth.uid()) and agent is null and card is null and pinned_at is null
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
