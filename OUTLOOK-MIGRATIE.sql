-- WerkHub v57: afspraken als blok naar Outlook (via een Google Apps Script dat vanaf Gmail mailt).
-- Alleen toevoegen. Nog NIET uitgevoerd. Volgorde:
--   HERINNERING-MIGRATIE.sql (v56) > dit bestand > werkhub-reminders (verify_jwt UIT) > de app.
-- De bestaande functies work_claim_reminders en work_claim_task_reminders blijven zoals ze zijn.
begin;
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
    and table_name = 'work_reminder_jobs' and column_name = 'nh_id')
  then raise exception 'Voer eerst HERINNERING-MIGRATIE.sql (v56) uit'; end if;
end $$;

-- 1. Bestaande taken staan uit; de app zet nieuwe taken zelf aan.
alter table public.work_tasks add column if not exists outlook_blok boolean not null default false;
alter table public.work_tasks add column if not exists outlook_naam text;
alter table public.work_reminder_settings add column if not exists outlook_aan boolean not null default false;

-- 2. Nieuwe soort in de wachtrij. De soorten van v56 staan er ook in.
alter table public.work_reminder_jobs drop constraint work_reminder_jobs_kind_check;
alter table public.work_reminder_jobs add constraint work_reminder_jobs_kind_check check (kind in (
  'daily_email','task_email','task_push','item_email','item_push','daily_telegram','task_telegram','item_telegram',
  'herinner_email','herinner_push','herinner_telegram','outlook_blok'));

-- 3. Klaarzetten en ophalen. due_at is hier de BEGINTIJD van de afspraak. De bestaande unieke regel
--    (user_id, task_id, kind, due_at) zorgt daarmee voor één mail per taak per begintijd.
--    p_task_id: de taak die net in het taakscherm is opgeslagen, die mag meteen weg. Al het andere
--    wacht 30 seconden, zodat Ongedaan in de app nog op tijd is.
create or replace function public.work_claim_outlook(p_user_id uuid, p_task_id uuid default null)
returns setof public.work_reminder_jobs
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
declare aan boolean;
begin
  -- Eén tegelijk: twee seintjes op hetzelfde moment wachten op elkaar.
  perform pg_advisory_xact_lock(hashtextextended('work_claim_outlook:' || p_user_id::text, 0));
  select s.outlook_aan into aan from public.work_reminder_settings s where s.user_id = p_user_id;

  update public.work_reminder_jobs j set status = 'cancelled'
  where j.user_id = p_user_id and j.kind = 'outlook_blok' and j.status in ('pending', 'sending')
    and (aan is not true or j.due_at <= now() or not exists (
      select 1 from public.work_tasks t where t.id = j.task_id and t.outlook_blok
        and t.project = 'pwn' and t.status <> 'klaar'
        and (t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam' = j.due_at));
  if aan is not true then return; end if;

  -- Geannuleerd vóór verzending (verzet en weer teruggezet)? Dan mag dezelfde regel opnieuw.
  -- Was hij toch al verstuurd, dan herkent het script de taak en de begintijd en mailt het niet nog eens.
  insert into public.work_reminder_jobs as j (user_id, task_id, kind, due_at)
  select p_user_id, t.id, 'outlook_blok', (t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam'
  from public.work_tasks t
  where t.outlook_blok and t.project = 'pwn' and t.status <> 'klaar'
    and t.deadline is not null and t.begin_tijd is not null
    and (t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam' > now()
    and (t.id = p_task_id or coalesce(t.updated_at, t.created_at) < now() - interval '30 seconds')
  on conflict (user_id, task_id, kind, due_at) do update
    set status = 'pending', attempts = 0, available_at = now(), last_error = null
    where j.status = 'cancelled' and j.sent_at is null;

  update public.work_reminder_jobs set status = 'failed', last_error = coalesce(last_error, 'retry_limit')
  where user_id = p_user_id and kind = 'outlook_blok' and status in ('pending', 'sending')
    and attempts >= 5 and available_at <= now();

  return query
  with candidates as (
    select id from public.work_reminder_jobs
    where user_id = p_user_id and kind = 'outlook_blok' and status in ('pending', 'sending')
      and available_at <= now() and due_at > now() and attempts < 5
    order by (task_id = p_task_id) desc nulls last, due_at limit 5 for update skip locked
  )
  update public.work_reminder_jobs j
  set status = 'sending', attempts = j.attempts + 1, available_at = now() + interval '5 minutes'
  from candidates c where j.id = c.id returning j.*;
end;
$function$;
revoke all on function public.work_claim_outlook(uuid, uuid) from public, anon, authenticated;
grant execute on function public.work_claim_outlook(uuid, uuid) to service_role;

-- 4. Wat de app mag zien: staat het aan, en hoe staat het met je eigen blokken. Geen inhoud.
create or replace function public.work_outlook_stand()
returns jsonb
language sql stable security definer set search_path to 'public', 'pg_temp'
as $function$
  select jsonb_build_object(
    'aan', coalesce((select s.outlook_aan from public.work_reminder_settings s where s.user_id = auth.uid()), false),
    'blokken', coalesce((select jsonb_agg(jsonb_build_object('taak', j.task_id, 'voor', j.due_at, 'status', j.status, 'fout', j.last_error))
      from public.work_reminder_jobs j
      where j.user_id = auth.uid() and j.kind = 'outlook_blok' and j.due_at > now() - interval '1 day'), '[]'::jsonb))
$function$;
revoke all on function public.work_outlook_stand() from public, anon;
grant execute on function public.work_outlook_stand() to authenticated;

commit;
