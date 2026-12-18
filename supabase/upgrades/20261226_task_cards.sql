-- Task cards: anyone in a chat can post a task (what, who, by when) that anyone there can tick off.
--
-- A task is an ordinary message with card = { "type": "task", "title", "assignee", "due" } and the
-- same in words in its body. Done is a ✓ reaction, so nothing else changes. Until now only agents
-- could post a card; people may now post exactly this one shape, and nothing else.
--
-- Safe to run more than once.

-- A well-formed task for chat t: a title of 1 to 200 characters, nobody or someone in this chat,
-- and no date or a real YYYY-MM-DD one. No other keys.
create or replace function public.task_card_ok(t uuid, c jsonb) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if c is null or jsonb_typeof(c) <> 'object' or c->>'type' is distinct from 'task' then return false; end if;
  if c - array['type', 'title', 'assignee', 'due'] <> '{}'::jsonb then return false; end if;
  if jsonb_typeof(c->'title') is distinct from 'string' or length(btrim(c->>'title')) not between 1 and 200 then return false; end if;
  if c ? 'assignee' and jsonb_typeof(c->'assignee') <> 'null' then
    if jsonb_typeof(c->'assignee') <> 'string' then return false; end if;
    if not exists (select 1 from public.team_members m where m.team_id = t and m.user_id = (c->>'assignee')::uuid) then return false; end if;
  end if;
  if c ? 'due' and jsonb_typeof(c->'due') <> 'null' then
    if jsonb_typeof(c->'due') <> 'string' or (c->>'due') !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
    if to_char((c->>'due')::date, 'YYYY-MM-DD') <> c->>'due' then return false; end if;
  end if;
  return true;
exception when others then
  -- A bad uuid or an impossible date (2026-02-30): not a task.
  return false;
end;
$$;
revoke all on function public.task_card_ok(uuid, jsonb) from public, anon;
grant execute on function public.task_card_ok(uuid, jsonb) to authenticated;

-- ---------- posting ----------
-- Same as before (only accepted members post; answer a request before you reply in it), except a
-- person's message may now carry a task card.
drop policy if exists "members post" on public.team_messages;
create policy "members post" on public.team_messages for insert to authenticated
  with check (author = (select auth.uid()) and agent is null and pinned_at is null
    and (card is null or public.task_card_ok(team_id, card))
    and public.is_active_member(team_id) and public.team_reply_ok(team_id, reply_to)
    and not public.dm_blocked(team_id));
