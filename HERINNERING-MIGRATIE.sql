-- WerkHub v56: herinnering op een zelf gekozen moment, bij een werktaak én een privétaak.
-- Alleen toevoegen: er wordt geen taak, notitie of melding gewist. Nog NIET uitgevoerd.
-- Volgorde: 1. dit bestand  2. edge function werkhub-reminders  3. edge function werkhub-agenda  4. de app.
-- Moet vóór de nieuwe app: zonder deze kolom mislukt opslaan mét herinnering.

-- Niet opnieuw uitvoeren na OUTLOOK-MIGRATIE.sql (v57): dan verdwijnt de Outlook-soort uit de wachtrij.

begin;

-- 1. Het moment staat op de taak zelf. De bestaande RLS (eigenaar_only) geldt vanzelf ook voor deze kolom.
alter table public.work_tasks add column if not exists herinner_at timestamptz;
alter table public.nh_taken   add column if not exists herinner_at timestamptz;
create index if not exists work_tasks_herinner on public.work_tasks(herinner_at) where herinner_at is not null;
create index if not exists nh_taken_herinner   on public.nh_taken(herinner_at)   where herinner_at is not null;

-- 2. De verzendlijst mag ook naar een privétaak wijzen.
alter table public.work_reminder_jobs add column if not exists nh_id uuid references public.nh_taken(id) on delete cascade;
create unique index if not exists work_nh_reminder_once on public.work_reminder_jobs(user_id, nh_id, kind, due_at) where nh_id is not null;
alter table public.work_reminder_jobs drop constraint work_reminder_jobs_kind_check;
alter table public.work_reminder_jobs add constraint work_reminder_jobs_kind_check check (kind in (
  'daily_email','task_email','task_push','item_email','item_push','daily_telegram','task_telegram','item_telegram',
  'herinner_email','herinner_push','herinner_telegram'));

-- 3. Klaarzetten en annuleren. Zelfde functie als nu, met het blok "herinner_" erbij.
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

  -- (v56) Ook in het weekend: Remy koos dit moment zelf. Ouder dan 6 uur sturen we niet meer.
  insert into public.work_reminder_jobs(user_id, task_id, nh_id, kind, due_at)
  select p_user_id, h.task_id, h.nh_id, c.kind, h.herinner_at
  from (select t.id as task_id, null::uuid as nh_id, t.herinner_at from public.work_tasks t
          where t.herinner_at is not null and t.status <> 'klaar'
        union all
        select null::uuid, n.id, n.herinner_at from public.nh_taken n
          where n.herinner_at is not null and not n.klaar) h
  cross join (values ('herinner_email', settings.task_email),
                     ('herinner_push', settings.task_push),
                     ('herinner_telegram', settings.task_telegram)) c(kind, enabled)
  where c.enabled and h.herinner_at between greatest(settings.enabled_at, now() - interval '6 hours') and now()
  on conflict do nothing;

  update public.work_reminder_jobs j set status = 'cancelled'
  where j.user_id = p_user_id and j.item_id is not null and j.status in ('pending', 'sending')
    and ((j.kind = 'item_email' and not settings.task_email)
      or (j.kind = 'item_push' and not settings.task_push)
      or (j.kind = 'item_telegram' and not settings.task_telegram)
      or not exists (select 1 from public.work_items i where i.id = j.item_id
        and i.herinner_user_id = p_user_id and not i.gesorteerd and i.herinner_at = j.due_at));

  -- Uitstellen via Telegram zet een extra melding klaar, tot 30 dagen na het gekozen moment.
  update public.work_reminder_jobs j set status = 'cancelled'
  where j.user_id = p_user_id and j.kind like 'herinner\_%' and j.status in ('pending', 'sending')
    and ((j.kind = 'herinner_email' and not settings.task_email)
      or (j.kind = 'herinner_push' and not settings.task_push)
      or (j.kind = 'herinner_telegram' and not settings.task_telegram)
      or not (exists (select 1 from public.work_tasks t where t.id = j.task_id
                and t.status <> 'klaar' and j.due_at between t.herinner_at and t.herinner_at + interval '30 days')
           or exists (select 1 from public.nh_taken n where n.id = j.nh_id
                and not n.klaar and j.due_at between n.herinner_at and n.herinner_at + interval '30 days')));

  return query select * from public.work_claim_task_reminders(p_user_id);
end;
$function$;
-- create or replace laat de bestaande rechten staan; voor de zekerheid nog eens vastgelegd.
revoke all on function public.work_claim_reminders(uuid) from public, anon, authenticated;
grant execute on function public.work_claim_reminders(uuid) to service_role;

-- 4. Op de minuut. De klok loopt elke minuut, maar roept de server alleen aan op het kwartier
--    (zoals nu) of als er echt iets te versturen is.
select cron.alter_job(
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

commit;

-- werkhub-reminders publiceren met verify_jwt UIT (cron en Telegram sturen geen login mee), zoals nu.
-- Terugdraaien: zet schedule terug op '*/15 * * * *' en zet work_claim_reminders terug uit
-- TELEGRAM-MIGRATIE.sql. De extra kolommen en de ruimere kind-check mogen blijven staan.
