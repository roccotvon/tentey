create extension if not exists pg_cron;

-- Email sign-ups create a user row as soon as a code is requested. Anyone who
-- never enters the code (a made-up or someone else's address) is removed after
-- 24 hours. Apple and Google accounts arrive verified and are never touched.
create or replace function public.purge_unverified_email_signups()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from auth.users u
  where u.email_confirmed_at is null
    and u.last_sign_in_at is null
    and coalesce(u.raw_app_meta_data->>'provider', 'email') = 'email'
    and u.created_at < now() - interval '24 hours';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.purge_unverified_email_signups() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'purge-unverified-email-signups';
select cron.schedule('purge-unverified-email-signups', '17 * * * *', $$select public.purge_unverified_email_signups()$$);
