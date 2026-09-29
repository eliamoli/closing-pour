-- Supabase production only: remove expired temporary review edits hourly.
create extension if not exists pg_cron;
select cron.schedule('closing-pour-expire-import-drafts','17 * * * *',$job$delete from public.import_drafts where expires_at < now()$job$);
