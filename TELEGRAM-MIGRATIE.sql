-- WerkHub v44: Telegram in plaats van WhatsApp.
-- De WhatsApp-koppeling heeft nooit een echt bericht verstuurd (alles stond in mockmodus).
-- Trigger en functies gaan weg; de tabellen work_whatsapp_* blijven staan (geen data wissen).

-- 1. WhatsApp uit
drop trigger if exists work_task_whatsapp_insert on public.work_tasks;
drop function if exists public.work_task_whatsapp_insert();
drop function if exists public.work_claim_whatsapp_jobs(uuid);
update public.work_whatsapp_settings set enabled = false, updated_at = now() where enabled;

-- 2. Telegram-koppeling. De edge function (service role) leest het bot-token;
--    de app zelf vraagt dit tabelletje nooit op.
create table if not exists public.work_telegram (
  user_id uuid primary key references auth.users(id) on delete cascade,
  bot_token text,
  bot_username text,
  webhook_secret text,
  chat_id bigint,
  link_code text,
  link_code_at timestamptz,
  linked_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.work_telegram enable row level security;
drop policy if exists eigenaar_only on public.work_telegram;
create policy eigenaar_only on public.work_telegram for all to authenticated
  using (auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid)
  with check (auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid);

-- 3. Instellingen per kanaal
alter table public.work_reminder_settings
  add column if not exists task_telegram boolean not null default false,
  add column if not exists daily_telegram boolean not null default false;

alter table public.work_reminder_jobs drop constraint if exists work_reminder_jobs_kind_check;
alter table public.work_reminder_jobs add constraint work_reminder_jobs_kind_check check (kind = any (array[
  'daily_email','task_email','task_push','item_email','item_push',
  'daily_telegram','task_telegram','item_telegram']));

create unique index if not exists work_daily_telegram_once
  on public.work_reminder_jobs (user_id, due_at) where kind = 'daily_telegram';

-- 4. Inplannen. Telegram komt 10 minuten voor de begintijd (mail/push blijven op 45).
--    "⏰ 15 min later" in Telegram maakt een extra job met een latere due_at; die wordt
--    alleen geannuleerd als de taak klaar/weg is, niet omdat de tijd niet op -10 valt.
create or replace function public.work_claim_task_reminders(p_user_id uuid)
 returns setof work_reminder_jobs
 language plpgsql security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  settings public.work_reminder_settings;
  local_today date := (now() at time zone 'Europe/Amsterdam')::date;
  overview_time timestamptz;
begin
  select * into settings from public.work_reminder_settings where user_id = p_user_id;
  if not found then return; end if;
  update public.work_reminder_settings set last_checked_at = now() where user_id = p_user_id;
  overview_time := (local_today + time '20:00') at time zone 'Europe/Amsterdam';

  -- Geen oude dagoverzichten alsnog sturen als de server pas morgen gestart wordt.
  insert into public.work_reminder_jobs(user_id, kind, due_at)
  select p_user_id, c.kind, overview_time
  from (values ('daily_email', settings.daily_email),
               ('daily_telegram', settings.daily_telegram)) c(kind, enabled)
  where c.enabled and now() >= overview_time and overview_time >= settings.enabled_at
  on conflict do nothing;

  insert into public.work_reminder_jobs(user_id, task_id, kind, due_at)
  select p_user_id, t.id, c.kind,
    ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') - c.voor
  from public.work_tasks t
  cross join (values ('task_email', settings.task_email, interval '45 minutes'),
                     ('task_push', settings.task_push, interval '45 minutes'),
                     ('task_telegram', settings.task_telegram, interval '10 minutes')) c(kind, enabled, voor)
  where t.project = 'pwn' and t.status <> 'klaar'
    and t.deadline is not null and t.begin_tijd is not null and c.enabled
    and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') > now()
    and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') - c.voor
      between settings.enabled_at and now()
  on conflict do nothing;

  -- Geannuleerde/verschoven/afgeronde taken en uitgeschakelde kanalen niet versturen.
  update public.work_reminder_jobs j set status = 'cancelled'
  where j.user_id = p_user_id and j.status in ('pending', 'sending') and j.item_id is null
    and (
      (j.kind like 'daily_%' and (
        (j.kind = 'daily_email' and not settings.daily_email) or
        (j.kind = 'daily_telegram' and not settings.daily_telegram) or
        (j.due_at at time zone 'Europe/Amsterdam')::date <> local_today))
      or (j.kind = 'task_email' and not settings.task_email)
      or (j.kind = 'task_push' and not settings.task_push)
      or (j.kind = 'task_telegram' and not settings.task_telegram)
      or (j.task_id is not null and j.kind in ('task_email', 'task_push') and not exists (
        select 1 from public.work_tasks t where t.id = j.task_id
          and t.project = 'pwn' and t.status <> 'klaar'
          and t.begin_tijd is not null and t.deadline is not null
          and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') > now()
          and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') - interval '45 minutes' = j.due_at
      ))
      or (j.task_id is not null and j.kind = 'task_telegram' and not exists (
        select 1 from public.work_tasks t where t.id = j.task_id
          and t.project = 'pwn' and t.status <> 'klaar'
          and t.begin_tijd is not null and t.deadline is not null
          and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') - interval '10 minutes' <= j.due_at
          and j.due_at < ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') + interval '6 hours'
      ))
    );

  -- Lease herstelt jobs als de server tijdens verzending stopt.
  update public.work_reminder_jobs set status = 'failed', last_error = 'retry_limit'
  where user_id = p_user_id and status in ('pending', 'sending')
    and attempts >= 5 and available_at <= now();

  return query
  with candidates as (
    select id from public.work_reminder_jobs
    where user_id = p_user_id and status in ('pending', 'sending')
      and available_at <= now() and due_at <= now() and attempts < 5
    order by due_at limit 20 for update skip locked
  )
  update public.work_reminder_jobs j
  set status = 'sending', attempts = j.attempts + 1,
      available_at = now() + interval '5 minutes'
  from candidates c where j.id = c.id returning j.*;
end;
$function$;

create or replace function public.work_claim_reminders(p_user_id uuid)
 returns setof work_reminder_jobs
 language plpgsql security definer
 set search_path to 'public', 'pg_temp'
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

-- 5. Elke 5 minuten controleren in plaats van elke 15, zodat "10 minuten ervoor" klopt.
select cron.alter_job(jobid, schedule := '*/5 * * * *')
from cron.job where jobname = 'werkhub-reminders-every-minute';

-- 6. (v45) Tweede telefoon: privé krijgt het overzicht voor morgen, werk de taken overdag.
alter table public.work_telegram
  add column if not exists chat_id_prive bigint,
  add column if not exists link_code_prive text,
  add column if not exists link_code_prive_at timestamptz,
  add column if not exists linked_prive_at timestamptz;

-- 7. (v46) Geen Telegram in het weekend: geen taakmeldingen op za/zo en geen
--    overzicht over za/zo (vrijdag- en zaterdagavond). Zondagavond komt maandag wel.
--    Lijstjesherinneringen die Remy zelf zet blijven gewoon komen.
create or replace function public.work_claim_task_reminders(p_user_id uuid)
 returns setof work_reminder_jobs
 language plpgsql security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  settings public.work_reminder_settings;
  local_today date := (now() at time zone 'Europe/Amsterdam')::date;
  overview_time timestamptz;
begin
  select * into settings from public.work_reminder_settings where user_id = p_user_id;
  if not found then return; end if;
  update public.work_reminder_settings set last_checked_at = now() where user_id = p_user_id;
  overview_time := (local_today + time '20:00') at time zone 'Europe/Amsterdam';

  -- Geen oude dagoverzichten alsnog sturen als de server pas morgen gestart wordt.
  insert into public.work_reminder_jobs(user_id, kind, due_at)
  select p_user_id, c.kind, overview_time
  from (values ('daily_email', settings.daily_email),
               ('daily_telegram', settings.daily_telegram)) c(kind, enabled)
  where c.enabled and now() >= overview_time and overview_time >= settings.enabled_at
    -- (v46) Telegram: geen overzicht over zaterdag of zondag. Zondagavond komt maandag wel.
    and (c.kind <> 'daily_telegram' or extract(isodow from local_today + 1) < 6)
  on conflict do nothing;

  insert into public.work_reminder_jobs(user_id, task_id, kind, due_at)
  select p_user_id, t.id, c.kind,
    ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') - c.voor
  from public.work_tasks t
  cross join (values ('task_email', settings.task_email, interval '45 minutes'),
                     ('task_push', settings.task_push, interval '45 minutes'),
                     ('task_telegram', settings.task_telegram, interval '10 minutes')) c(kind, enabled, voor)
  where t.project = 'pwn' and t.status <> 'klaar'
    and t.deadline is not null and t.begin_tijd is not null and c.enabled
    -- (v46) Telegram: in het weekend geen taakmeldingen.
    and (c.kind <> 'task_telegram' or extract(isodow from t.deadline) < 6)
    and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') > now()
    and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') - c.voor
      between settings.enabled_at and now()
  on conflict do nothing;

  -- Geannuleerde/verschoven/afgeronde taken en uitgeschakelde kanalen niet versturen.
  update public.work_reminder_jobs j set status = 'cancelled'
  where j.user_id = p_user_id and j.status in ('pending', 'sending') and j.item_id is null
    and (
      (j.kind like 'daily_%' and (
        (j.kind = 'daily_email' and not settings.daily_email) or
        (j.kind = 'daily_telegram' and not settings.daily_telegram) or
        (j.due_at at time zone 'Europe/Amsterdam')::date <> local_today))
      or (j.kind = 'task_email' and not settings.task_email)
      or (j.kind = 'task_push' and not settings.task_push)
      or (j.kind = 'task_telegram' and not settings.task_telegram)
      or (j.task_id is not null and j.kind in ('task_email', 'task_push') and not exists (
        select 1 from public.work_tasks t where t.id = j.task_id
          and t.project = 'pwn' and t.status <> 'klaar'
          and t.begin_tijd is not null and t.deadline is not null
          and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') > now()
          and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') - interval '45 minutes' = j.due_at
      ))
      or (j.task_id is not null and j.kind = 'task_telegram' and not exists (
        select 1 from public.work_tasks t where t.id = j.task_id
          and t.project = 'pwn' and t.status <> 'klaar'
          and t.begin_tijd is not null and t.deadline is not null
          and ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') - interval '10 minutes' <= j.due_at
          and j.due_at < ((t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam') + interval '6 hours'
      ))
    );

  -- Lease herstelt jobs als de server tijdens verzending stopt.
  update public.work_reminder_jobs set status = 'failed', last_error = 'retry_limit'
  where user_id = p_user_id and status in ('pending', 'sending')
    and attempts >= 5 and available_at <= now();

  return query
  with candidates as (
    select id from public.work_reminder_jobs
    where user_id = p_user_id and status in ('pending', 'sending')
      and available_at <= now() and due_at <= now() and attempts < 5
    order by due_at limit 20 for update skip locked
  )
  update public.work_reminder_jobs j
  set status = 'sending', attempts = j.attempts + 1,
      available_at = now() + interval '5 minutes'
  from candidates c where j.id = c.id returning j.*;
end;
$function$;


-- 8. (v47) Telegram 20 min vooraf (check draait weer elke 15 min). Zie migratie
--    werkhub_telegram_20_min_vooraf: in sectie 4 en 7 wordt interval 10 minutes -> 20 minutes.
