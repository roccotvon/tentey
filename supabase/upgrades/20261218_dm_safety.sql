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
