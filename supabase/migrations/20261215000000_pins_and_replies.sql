-- Pinned messages and replies. Anyone in a team can pin a message (a decision, a shared note, an
-- agent's answer) so it stays at the top of the chat, and the conversation about it continues as
-- replies under it, the way Slack pins and threads work.

alter table public.team_messages
  add column pinned_at timestamptz,
  add column pinned_by uuid references auth.users (id) on delete set null,
  add column reply_to uuid references public.team_messages (id) on delete cascade;

create index team_messages_replies on public.team_messages (reply_to, created_at) where reply_to is not null;
create index team_messages_pinned on public.team_messages (team_id, pinned_at desc) where pinned_at is not null;

-- A reply must be to a message in the same team, and only one level deep.
create or replace function public.team_reply_ok(t uuid, parent uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select parent is null
    or exists (select 1 from public.team_messages p where p.id = parent and p.team_id = t and p.reply_to is null);
$$;
revoke all on function public.team_reply_ok(uuid, uuid) from public, anon;
grant execute on function public.team_reply_ok(uuid, uuid) to authenticated;

drop policy "members post" on public.team_messages;
create policy "members post" on public.team_messages for insert to authenticated
  with check (
    author = (select auth.uid())
    and agent is null
    and pinned_at is null
    and public.is_team_member(team_id)
    and public.team_reply_ok(team_id, reply_to)
  );

-- Pinning goes through this, so nobody can edit someone else's words while pinning them.
create or replace function public.pin_message(m uuid, pin boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t uuid;
begin
  select team_id into t from public.team_messages where id = m and reply_to is null;
  if t is null or not public.is_team_member(t) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.team_messages
     set pinned_at = case when pin then now() else null end,
         pinned_by = case when pin then auth.uid() else null end
   where id = m;
end;
$$;
revoke all on function public.pin_message(uuid, boolean) from public, anon;
grant execute on function public.pin_message(uuid, boolean) to authenticated;
