-- Emoji reactions on team messages, from people and from the team's agents.
-- team_id is copied from the message by a trigger, so a reaction can never be filed under a team
-- the message isn't in. Agents react through the server (service role), never from the app.

create table public.team_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.team_messages (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid default auth.uid() references auth.users (id) on delete cascade,
  agent text check (agent in ('tentey', 'recap', 'draft')),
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
