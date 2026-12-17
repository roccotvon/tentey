-- Spend caps and two tighter helpers, from the pre-launch security review.
--
-- 1. Daily caps for texting yourself a note ('text') and team pushes ('notify'), which had only a
--    per-minute limit.
-- 2. One budget for the whole service: every AI call counts against a per-day total, so a crowd of
--    new accounts can't run up the bill past it. The server sets the cap (GLOBAL_DAILY_AI).
-- 3. dm_blocked and team_reply_ok only answer for a team you're in (the server, with no user, still
--    gets an answer). Before, they answered for any ids you guessed.
--
-- Safe to run more than once. The server works before and after it.

alter table public.daily_usage drop constraint if exists daily_usage_kind_check;
alter table public.daily_usage add constraint daily_usage_kind_check
  check (kind = any (array['notes', 'ask', 'transcribe', 'day', 'text', 'notify']));

create table if not exists public.global_usage (
  day date not null,
  kind text not null check (length(kind) <= 32),
  used integer not null default 0,
  primary key (day, kind)
);
alter table public.global_usage enable row level security;
-- No policies: only the server (service role) reads or writes it.

create or replace function public.use_global(p_kind text, p_cap integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare d date := (now() at time zone 'utc')::date; n integer;
begin
  insert into public.global_usage (day, kind, used) values (d, p_kind, 0)
  on conflict (day, kind) do nothing;
  update public.global_usage set used = used + 1
   where day = d and kind = p_kind and used < p_cap
  returning used into n;
  return n is not null;
end;
$$;
revoke all on function public.use_global(text, integer) from public, anon, authenticated;
grant execute on function public.use_global(text, integer) to service_role;

create or replace function public.dm_blocked(t uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select ((select auth.uid()) is null or public.is_team_member(t)) and exists (
    select 1
    from public.teams tm
    join public.team_members a on a.team_id = tm.id
    join public.team_members b on b.team_id = tm.id and b.user_id <> a.user_id
    join public.user_blocks x on x.blocker = a.user_id and x.blocked = b.user_id
    where tm.id = t and tm.kind = 'dm'
  );
$$;

create or replace function public.team_reply_ok(t uuid, parent uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select ((select auth.uid()) is null or public.is_team_member(t)) and (parent is null
    or exists (select 1 from public.team_messages p where p.id = parent and p.team_id = t and p.reply_to is null));
$$;
