-- Terug naar v60 zonder iets te wissen. Zet Outlook uit; taken en blokken in Outlook blijven staan.
-- Volgorde: 1. dit bestand  2. werkhub-reminders en app van v60 (tag voor-v61)  3. OUTLOOK-MIGRATIE.sql opnieuw
-- (zet work_claim_outlook en work_outlook_stand terug)  4. pas daarna de schakelaar weer aan.
-- Wat v61 verstuurd heeft komt als "verstuurd" in de oude wachtrij, zodat v60 het niet nog eens stuurt. De klok gaat terug naar v56-v60.
begin;
update public.work_reminder_settings set outlook_aan = false;
-- Eerst alles wat v61 had overgenomen vrijgeven, daarna terugzetten wat er nu (misschien) echt in Outlook staat.
update public.work_reminder_jobs set status = 'cancelled', sent_at = null, last_error = null
where kind = 'outlook_blok' and last_error = 'overgenomen_v61' and due_at > now();
insert into public.work_reminder_jobs as j (user_id, task_id, kind, due_at, status, sent_at)
select distinct on (b.user_id, b.task_id, b.moment) b.user_id, b.task_id, 'outlook_blok', b.moment, 'sent', coalesce(b.sent_at, now())
from public.work_outlook_blok b join public.work_tasks t on t.id = b.task_id
where b.moment > now() and (b.status in ('staat', 'weg') or (b.status = 'zet' and (b.misschien or b.bezig)))
on conflict (user_id, task_id, kind, due_at) do update set status = 'sent', sent_at = excluded.sent_at, last_error = null;
do $do$ begin
  if to_regclass('cron.job') is not null then
    perform cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'werkhub-reminders-every-minute'),
  schedule := '* * * * *',
  command := $cron$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'werkhub_reminder_url'),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-reminder-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'werkhub_reminder_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000)
  where extract(minute from now())::int % 15 = 0
    or exists (select 1 from public.work_items where not gesorteerd and herinner_at between now() - interval '2 minutes' and now())
    or exists (select 1 from public.work_tasks where status <> 'klaar' and herinner_at between now() - interval '2 minutes' and now())
    or exists (select 1 from public.nh_taken where not klaar and herinner_at between now() - interval '2 minutes' and now())
    or exists (select 1 from public.work_reminder_jobs where status in ('pending','sending')
      and due_at <= now() and available_at <= now() and attempts < 5);
  $cron$);
  end if;
end $do$;
commit;
