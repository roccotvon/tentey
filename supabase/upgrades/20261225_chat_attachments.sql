-- Photos and PDFs in chats. Safe to run more than once.
--
-- A message can carry up to 10 files. The files live in a private storage bucket, `chat-files`,
-- one folder per chat (`<team id>/<random>.<ext>`), and only the people in that chat can read
-- them: the apps ask for a short-lived signed link to show one. The message keeps a small list
-- describing them (kind, where, name, size, and a photo's size or a PDF's page count and a
-- picture of its first page), so a chat
-- can lay out its thumbnails before they load and the chat list can say "Sent a photo".

-- ---------- the message ----------
alter table public.team_messages add column if not exists attachments jsonb;

-- A message needs words, a note or a file. (The original check only knew words and notes.)
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.team_messages'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%char_length(body) > 0%'
      and pg_get_constraintdef(oid) ilike '%note IS NOT NULL%'
      and pg_get_constraintdef(oid) not ilike '%attachments%'
  loop
    execute format('alter table public.team_messages drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.team_messages drop constraint if exists team_messages_has_content;
alter table public.team_messages add constraint team_messages_has_content
  check (char_length(body) > 0 or note is not null or attachments is not null);

-- A file in the bucket that the person sending the message put there themselves (an agent posting
-- through the server has no signed-in person, and its uploads have no owner).
create or replace function public.chat_file_ours(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from storage.objects o
    where o.bucket_id = 'chat-files' and o.name = object_name
      and ((select auth.uid()) is null or o.owner_id = (select auth.uid())::text)
  );
$$;
revoke all on function public.chat_file_ours(text) from public, anon, authenticated;

-- Each file must be one the sender's chat holds: the right shape, in this chat's folder, already
-- uploaded by them. People can't point a message at another chat's files, or at someone else's.
create or replace function public.message_attachments_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a jsonb;
begin
  if new.attachments is null then return new; end if;
  if jsonb_typeof(new.attachments) <> 'array' or jsonb_array_length(new.attachments) not between 1 and 10 then
    raise exception 'Send up to 10 files at a time.' using errcode = '22023';
  end if;
  for a in select value from jsonb_array_elements(new.attachments) loop
    if jsonb_typeof(a) <> 'object'
       or coalesce(a ->> 'kind', '') not in ('image', 'pdf')
       or coalesce(a ->> 'path', '') !~ ('^' || new.team_id::text || '/[A-Za-z0-9_-]{8,64}\.(jpg|png|gif|webp|pdf)$')
       or ((a ->> 'kind') = 'pdf') <> ((a ->> 'path') like '%.pdf')
       or char_length(coalesce(a ->> 'name', '')) not between 1 and 200
       or coalesce(a ->> 'size', '') !~ '^[0-9]{1,9}$'
       or exists (select 1 from jsonb_each(a) f where f.key in ('width', 'height', 'pages') and f.value::text !~ '^[0-9]{1,6}$')
       or not public.chat_file_ours(a ->> 'path')
       -- A PDF can bring a picture of its first page, a JPEG next to it in the same folder.
       or (a ? 'thumb' and (
            (a ->> 'kind') <> 'pdf'
            or coalesce(a ->> 'thumb', '') !~ ('^' || new.team_id::text || '/[A-Za-z0-9_-]{8,64}\.jpg$')
            or not public.chat_file_ours(a ->> 'thumb')))
    then
      raise exception 'That file isn’t one Tentey can send.' using errcode = '22023';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.message_attachments_guard() from public, anon, authenticated;
drop trigger if exists team_messages_attachments on public.team_messages;
create trigger team_messages_attachments before insert or update of attachments on public.team_messages
  for each row execute function public.message_attachments_guard();

-- ---------- the files ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-files', 'chat-files', false, 26214400, array['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- The chat a file belongs to: its first folder, when that is a chat id.
create or replace function public.chat_file_team(object_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case
    when split_part(object_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(object_name, '/', 1)::uuid
  end;
$$;
revoke all on function public.chat_file_team(text) from public, anon;
grant execute on function public.chat_file_team(text) to authenticated;

-- Everyone in the chat reads its files (someone with a request they haven't answered too, as they
-- can read its messages). Only accepted members add files, not into a DM with a block, and nobody
-- replaces one. You can delete your own (the apps do when you delete the message).
drop policy if exists "chat members read chat files" on storage.objects;
create policy "chat members read chat files" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and public.is_team_member(public.chat_file_team(name)));

drop policy if exists "chat members add chat files" on storage.objects;
create policy "chat members add chat files" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-files'
    and public.is_active_member(public.chat_file_team(name))
    and not public.dm_blocked(public.chat_file_team(name))
  );

drop policy if exists "you delete your chat files" on storage.objects;
create policy "you delete your chat files" on storage.objects for delete to authenticated
  using (bucket_id = 'chat-files' and owner_id = (select auth.uid())::text);

-- ---------- the chat list ----------
-- The last message in each chat now says whether it carried files, for "Sent a photo".
drop function if exists public.latest_messages(uuid[]);
create function public.latest_messages(ids uuid[]) returns table (team_id uuid, body text, note_title text, created_at timestamptz, author uuid, agent text, members integer, notes integer, attachments jsonb)
language sql stable security invoker set search_path = '' as $$
  select distinct on (m.team_id) m.team_id, m.body, m.note ->> 'title', m.created_at, m.author, m.agent,
    (select count(*)::integer from public.team_members x where x.team_id = m.team_id),
    (select count(*)::integer from public.team_messages n where n.team_id = m.team_id and n.note is not null),
    m.attachments
  from public.team_messages m
  where m.team_id = any (ids) and m.reply_to is null
    and not exists (select 1 from public.user_blocks b where b.blocker = (select auth.uid()) and b.blocked = m.author)
  order by m.team_id, m.created_at desc;
$$;
revoke all on function public.latest_messages(uuid[]) from public, anon;
grant execute on function public.latest_messages(uuid[]) to authenticated;
