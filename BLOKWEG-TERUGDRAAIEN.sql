-- Terug naar v60 zonder iets te wissen. Zet Outlook uit; taken en blokken in Outlook blijven staan.
-- Volgorde: 1. dit bestand  2. werkhub-reminders en app van v60 (tag voor-v61)  3. OUTLOOK-MIGRATIE.sql opnieuw
-- (zet work_claim_outlook en work_outlook_stand terug)  4. pas daarna de schakelaar weer aan.
-- Let op: v60 weet niet wat v61 verstuurd heeft. Blokken die al in Outlook staan kan hij dus nog een keer sturen:
-- zet bij die taken eerst het Outlook-vinkje uit. De klok gaat terug naar v56-v60.
begin;
update public.work_reminder_settings set outlook_aan = false;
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
