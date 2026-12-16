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
