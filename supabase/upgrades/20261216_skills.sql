-- Skills: a team's own agents, plus event cards agents can post. Safe to run more than once.

-- 1. Agents are any skill now, not just tentey/recap/draft: replace the fixed lists with a name check.
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as tbl, c.conname
    from pg_constraint c
    where c.contype = 'c'
      and c.conrelid in ('public.team_messages'::regclass, 'public.team_reactions'::regclass)
      and pg_get_constraintdef(c.oid) like '%agent%'
      and pg_get_constraintdef(c.oid) like '%tentey%'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;
alter table public.team_messages drop constraint if exists team_messages_agent_slug;
alter table public.team_messages add constraint team_messages_agent_slug check (agent is null or agent ~ '^[a-z0-9-]{1,32}$');
alter table public.team_reactions drop constraint if exists team_reactions_agent_slug;
alter table public.team_reactions add constraint team_reactions_agent_slug check (agent is null or agent ~ '^[a-z0-9-]{1,32}$');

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
