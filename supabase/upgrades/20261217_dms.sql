-- Direct messages: a DM is a two-person team (kind 'dm'), so chat, reactions, agents and push all
-- work the same. start_dm opens the one you already have with someone, or makes it. Safe to rerun.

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
