-- Channels inside a team. Every team has "General" (messages with no channel_id) plus any channels
-- its members make, like #design. A message belongs to one channel; a reply always lives in its
-- parent's channel. Agents read only the channel they were called in.

create table public.team_channels (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40 and lower(btrim(name)) <> 'general'),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index team_channels_team_name on public.team_channels (team_id, lower(name));
create index team_channels_team on public.team_channels (team_id, created_at);

alter table public.team_channels enable row level security;
create policy "members see channels" on public.team_channels for select to authenticated
  using (public.is_team_member(team_id));
create policy "members make channels" on public.team_channels for insert to authenticated
  with check (created_by = (select auth.uid()) and public.is_team_member(team_id));
create policy "creator or owner renames channels" on public.team_channels for update to authenticated
  using (public.is_team_member(team_id) and (created_by = (select auth.uid()) or public.is_team_owner(team_id)))
  with check (public.is_team_member(team_id) and (created_by = (select auth.uid()) or public.is_team_owner(team_id)));
create policy "creator or owner deletes channels" on public.team_channels for delete to authenticated
  using (created_by = (select auth.uid()) or public.is_team_owner(team_id));

-- Renaming is the only change: a channel can't be moved to another team or handed to someone else.
revoke update on public.team_channels from authenticated, anon;
grant update (name) on public.team_channels to authenticated;

-- Deleting a channel deletes its messages (and their replies and reactions) for everyone.
alter table public.team_messages
  add column channel_id uuid references public.team_channels (id) on delete cascade;
create index team_messages_channel on public.team_messages (team_id, channel_id, created_at desc);

-- On every insert (the app's and the server's): a reply takes its parent's channel, and a message
-- can only go into a channel of its own team.
create or replace function public.team_message_channel() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.reply_to is not null then
    select p.channel_id into new.channel_id from public.team_messages p where p.id = new.reply_to;
  end if;
  if new.channel_id is not null
     and not exists (select 1 from public.team_channels c where c.id = new.channel_id and c.team_id = new.team_id) then
    raise exception 'channel is not in this team' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.team_message_channel() from public, anon, authenticated;
create trigger team_messages_channel before insert on public.team_messages
  for each row execute function public.team_message_channel();

-- Channels appear, get renamed and disappear live for everyone in the team.
alter table public.team_channels replica identity full;
alter publication supabase_realtime add table public.team_channels;
