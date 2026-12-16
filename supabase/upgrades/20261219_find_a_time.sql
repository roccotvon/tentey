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
