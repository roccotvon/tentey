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
