-- Note links: tentey.com/n/<code>. Sharing a note as a link saves a copy of it as it is now; anyone
-- with the link who signs in to Tentey can read that copy and keep their own. The web page only names
-- the note and who shared it, so reading it takes the app.
--
-- One link per note: sharing the same note again refreshes the copy and keeps the link. Turning the
-- link off deletes it, and a new share makes a new link. Codes are 72 random bits, never guessable.
--
-- Safe to run more than once.

create table if not exists public.note_links (
  code text primary key check (code ~ '^[A-Za-z0-9]{12,32}$'),
  owner uuid not null references auth.users (id) on delete cascade,
  note_id text not null check (length(note_id) <= 128),
  title text not null default '' check (length(title) <= 300),
  note jsonb not null check (jsonb_typeof(note) = 'object' and pg_column_size(note) <= 400000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner, note_id)
);
alter table public.note_links enable row level security;

drop policy if exists "you see your note links" on public.note_links;
create policy "you see your note links" on public.note_links for select to authenticated
  using (owner = (select auth.uid()));
drop policy if exists "you turn off your note links" on public.note_links;
create policy "you turn off your note links" on public.note_links for delete to authenticated
  using (owner = (select auth.uid()));
-- No insert or update policy: links are made through note_link_share below.

create or replace function public.note_link_share(p_note_id text, p_note jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare me uuid := (select auth.uid()); c text;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select code into c from public.note_links where owner = me and note_id = p_note_id;
  if c is null then
    c := translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/=', 'xyz');
    insert into public.note_links (code, owner, note_id, title, note)
    values (c, me, p_note_id, left(coalesce(p_note->>'title', ''), 300), p_note);
  else
    update public.note_links set note = p_note, title = left(coalesce(p_note->>'title', ''), 300), updated_at = now()
     where code = c;
  end if;
  return c;
end;
$$;

-- What a signed-in person sees when they open a link: the copy and who shared it.
create or replace function public.note_link_open(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare me uuid := (select auth.uid()); l record;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_code !~ '^[A-Za-z0-9]{12,32}$' then return null; end if;
  select n.owner, n.note, coalesce(nullif(p.name, ''), '@' || p.username, 'Someone') as from_name
    into l
    from public.note_links n left join public.profiles p on p.id = n.owner
   where n.code = p_code;
  if not found then return null; end if;
  -- Blocked either way: the link doesn't open.
  if exists (select 1 from public.user_blocks b where (b.blocker = me and b.blocked = l.owner) or (b.blocker = l.owner and b.blocked = me)) then
    return null;
  end if;
  return jsonb_build_object('note', l.note, 'from', l.from_name, 'mine', l.owner = me);
end;
$$;

revoke all on function public.note_link_share(text, jsonb) from public, anon;
revoke all on function public.note_link_open(text) from public, anon;
grant execute on function public.note_link_share(text, jsonb) to authenticated;
grant execute on function public.note_link_open(text) to authenticated;
