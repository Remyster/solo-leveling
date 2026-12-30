-- Zet de herinneringen terug naar de stand van vóór v56 (30-12-2026). Wist geen taken of notities.
-- De extra kolommen en de ruimere kind-check blijven staan: die storen de oude versie niet.
-- Zet daarna ook de oude app en functies terug uit de git-tag "voor-v56".
begin;
update public.work_reminder_jobs set status = 'cancelled'
  where kind like 'herinner\_%' and status in ('pending', 'sending');

create or replace function public.work_claim_reminders(p_user_id uuid)
returns setof public.work_reminder_jobs
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
declare settings public.work_reminder_settings;
begin
  select * into settings from public.work_reminder_settings where user_id = p_user_id;
  if not found then return; end if;
  insert into public.work_reminder_jobs(user_id, item_id, kind, due_at)
  select p_user_id, i.id, c.kind, i.herinner_at
  from public.work_items i
  cross join (values ('item_email', settings.task_email),
                     ('item_push', settings.task_push),
                     ('item_telegram', settings.task_telegram)) c(kind, enabled)
  where i.herinner_user_id = p_user_id and not i.gesorteerd and c.enabled
    and i.herinner_at between settings.enabled_at and now()
  on conflict do nothing;
  update public.work_reminder_jobs j set status = 'cancelled'
  where j.user_id = p_user_id and j.item_id is not null and j.status in ('pending', 'sending')
    and ((j.kind = 'item_email' and not settings.task_email)
      or (j.kind = 'item_push' and not settings.task_push)
      or (j.kind = 'item_telegram' and not settings.task_telegram)
      or not exists (select 1 from public.work_items i where i.id = j.item_id
        and i.herinner_user_id = p_user_id and not i.gesorteerd and i.herinner_at = j.due_at));
  return query select * from public.work_claim_task_reminders(p_user_id);
end;
$function$;

select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'werkhub-reminders-every-minute'),
  schedule := '*/15 * * * *',
  command := $cron$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'werkhub_reminder_url'),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-reminder-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'werkhub_reminder_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000);
  $cron$);
commit;
