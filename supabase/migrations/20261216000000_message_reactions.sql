
-- Push tokens: one row per device, so teammates' messages and agent replies reach your phone.
-- Only you can see or change your own tokens; the server reads them with the service role.
create table public.push_tokens (
  token text primary key check (char_length(token) between 10 and 200),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  platform text not null default 'ios' check (platform in ('ios', 'android')),
  updated_at timestamptz not null default now()
);
create index push_tokens_user on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
create policy "you see your devices" on public.push_tokens for select to authenticated using (user_id = (select auth.uid()));
create policy "you add your devices" on public.push_tokens for insert to authenticated with check (user_id = (select auth.uid()));
create policy "you update your devices" on public.push_tokens for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "you remove your devices" on public.push_tokens for delete to authenticated using (user_id = (select auth.uid()));
