-- WerkHub v59: werktaken met datum en begintijd staan vanzelf in je eigen Google-agenda.
-- Verzetten, hernoemen, afvinken en weggooien gaat vanzelf mee.
-- Raakt geen bestaande gegevens aan: één extra kolom (standaard uit) en één nieuwe tabel.
-- Mag twee keer uitgevoerd worden. Terugdraaien: AGENDA-TERUGDRAAIEN.sql.
begin;

alter table public.work_reminder_settings add column if not exists agenda_aan boolean not null default false;

-- Eén regel per taak die in Google staat of moet komen. Bewust geen foreign key naar work_tasks:
-- is de taak weg, dan moet deze regel er nog zijn om de afspraak op te ruimen.
create table if not exists public.work_agenda_sync (
  id uuid primary key default gen_random_uuid(),   -- nummer van de afspraak bij het Google-script
  user_id uuid not null,
  task_id uuid not null unique,
  moment timestamptz not null,                     -- begintijd zoals die (als laatste) in Google staat
  hash text,                                       -- wat er zeker in Google staat; leeg = onbekend
  poging_hash text,                                -- wat we het laatst probeerden ('weg' = verwijderen)
  status text not null default 'wacht' check (status in ('wacht','bezig','ok','mislukt')),
  attempts int not null default 0,
  available_at timestamptz not null default now(),
  last_error text
);
-- Begintijd van een poging zonder zeker antwoord: de afspraak kan daar al staan.
alter table public.work_agenda_sync add column if not exists poging_moment timestamptz;
alter table public.work_agenda_sync enable row level security;
-- Geen policies: alleen de server komt erbij.
revoke all on public.work_agenda_sync from public, anon, authenticated;
grant select, insert, update, delete on public.work_agenda_sync to service_role;

-- Vergelijkt je taken met wat er in Google staat en geeft het werk terug dat nu gedaan moet worden.
create or replace function public.work_claim_agenda(p_user_id uuid)
returns table (id uuid, actie text, hash text, titel text, waar text, begin_op text, eind_op text)
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
#variable_conflict use_column
begin
  perform pg_advisory_xact_lock(hashtextextended('work_claim_agenda:' || p_user_id::text, 0));
  if not exists (select 1 from public.work_reminder_settings s where s.user_id = p_user_id and s.agenda_aan) then return; end if;

  create temp table if not exists pg_temp._gewenst (task_id uuid primary key, vast boolean, moment timestamptz, hash text,
    titel text, waar text, begin_op text, eind_op text) on commit drop;
  truncate pg_temp._gewenst;
  insert into pg_temp._gewenst
  select x.id, x.vast, x.b at time zone 'Europe/Amsterdam', md5(jsonb_build_array(x.titel, x.waar, x.b, x.e)::text),
    x.titel, x.waar, to_char(x.b, 'YYYY-MM-DD HH24:MI'), to_char(x.e, 'YYYY-MM-DD HH24:MI')
  from (
    select t.id, coalesce(t.herhaling, 'eenmalig') <> 'eenmalig' as vast,
      case when t.team_id is null then left(coalesce(nullif(btrim(t.titel), ''), 'Taak'), 200) else 'Teamactie' end as titel,
      case when t.team_id is null then left(coalesce(t.waar, ''), 200) else '' end as waar,
      t.deadline + t.begin_tijd as b,
      case when t.eind_tijd > t.begin_tijd then t.deadline + t.eind_tijd else t.deadline + t.begin_tijd + interval '1 hour' end as e
    from public.work_tasks t
    where t.project = 'pwn' and t.status <> 'klaar' and t.deadline is not null and t.begin_tijd is not null
  ) x;

  -- Vaste taak die al geweest is en nu op de volgende datum staat: de oude afspraak blijft als
  -- geschiedenis staan, de nieuwe datum krijgt een eigen afspraak.
  delete from public.work_agenda_sync r using pg_temp._gewenst g
  where r.user_id = p_user_id and g.task_id = r.task_id and g.vast and greatest(r.moment, r.poging_moment) <= now() and g.moment <> greatest(r.moment, r.poging_moment)
    and not (r.status = 'bezig' and r.available_at > now());
  -- Taak klaar, weg of zonder tijd: wat al geweest is blijft staan, wat nooit verstuurd is hoeft niet weg.
  delete from public.work_agenda_sync r
  where r.user_id = p_user_id and not exists (select 1 from pg_temp._gewenst g where g.task_id = r.task_id)
    and (greatest(r.moment, r.poging_moment) <= now() or r.poging_hash is null) and not (r.status = 'bezig' and r.available_at > now());

  insert into public.work_agenda_sync (user_id, task_id, moment)
  select p_user_id, g.task_id, g.moment from pg_temp._gewenst g where g.moment > now()
  on conflict (task_id) do nothing;

  -- Iets anders dan de vorige poging? Dan weer vanaf nul proberen.
  -- Gaf Google net geen antwoord, dan kan die opdracht nog lopen: eerst even wachten (hooguit 3 minuten).
  update public.work_agenda_sync r set attempts = 0, status = 'wacht',
    last_error = case when r.last_error = 'agenda_geen_antwoord' and r.available_at > now() then r.last_error end,
    available_at = case when r.last_error = 'agenda_geen_antwoord' then greatest(least(r.available_at, now() + interval '3 minutes'), now()) else now() end
  from (select r2.id, coalesce(g.hash, 'weg') as doel from public.work_agenda_sync r2 left join pg_temp._gewenst g on g.task_id = r2.task_id) d
  where d.id = r.id and r.user_id = p_user_id and r.hash is distinct from d.doel and r.poging_hash is distinct from d.doel
    and not (r.status = 'bezig' and r.available_at > now());

  -- Eén tegelijk: breekt de ronde af, dan hebben de andere taken geen poging verloren.
  return query
  with kandidaat as (
    select r.id, coalesce(g.hash, 'weg') as doel, g.moment, g.titel, g.waar, g.begin_op, g.eind_op
    from public.work_agenda_sync r left join pg_temp._gewenst g on g.task_id = r.task_id
    where r.user_id = p_user_id and r.hash is distinct from coalesce(g.hash, 'weg')
      and r.available_at <= now()
    order by r.attempts, r.moment limit 1
  ), bezig as (
    -- hash leeg: tot het script antwoordt weten we niet zeker wat er in Google staat.
    update public.work_agenda_sync r set status = 'bezig', hash = null, poging_hash = k.doel,
      poging_moment = greatest(r.poging_moment, k.moment),
      attempts = r.attempts + 1, available_at = now() + interval '5 minutes'
    from kandidaat k where r.id = k.id returning r.id
  )
  select k.id, case when k.doel = 'weg' then 'weg' else 'zet' end, k.doel, k.titel, k.waar, k.begin_op, k.eind_op
  from kandidaat k join bezig b on b.id = k.id;
end;
$function$;
revoke all on function public.work_claim_agenda(uuid) from public, anon, authenticated;
grant execute on function public.work_claim_agenda(uuid) to service_role;

-- Uitkomst van één afspraak. p_fout leeg = gelukt.
create or replace function public.work_klaar_agenda(p_id uuid, p_hash text, p_begin text, p_fout text default null)
returns void
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
begin
  if p_fout is null and p_hash = 'weg' then
    delete from public.work_agenda_sync where id = p_id and poging_hash = p_hash;
  elsif p_fout is null then
    update public.work_agenda_sync set status = 'ok', hash = p_hash, attempts = 0, available_at = now(), last_error = null,
      poging_moment = null, moment = p_begin::timestamp at time zone 'Europe/Amsterdam'
    where id = p_id and poging_hash = p_hash;
  else
    update public.work_agenda_sync set status = case when attempts >= 5 then 'mislukt' else 'wacht' end,
      last_error = left(p_fout, 60),
      -- Na vijf keer niet opgeven maar rustiger: elke 3 uur. De app toont dan een melding.
      available_at = now() + case when attempts >= 5 then interval '3 hours' else attempts * interval '3 minutes' end
    where id = p_id and poging_hash = p_hash;
  end if;
end;
$function$;
revoke all on function public.work_klaar_agenda(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.work_klaar_agenda(uuid, text, text, text) to service_role;

-- Aan of uit. Bij aanzetten krijgt alles wat eerder mislukte een nieuwe kans.
create or replace function public.work_zet_agenda(p_user_id uuid, p_aan boolean)
returns void
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
begin
  insert into public.work_reminder_settings (user_id, agenda_aan) values (p_user_id, p_aan)
  on conflict (user_id) do update set agenda_aan = excluded.agenda_aan;
  if p_aan then
    update public.work_agenda_sync set attempts = 0, available_at = now(), status = 'wacht'
    where user_id = p_user_id and (status = 'mislukt' or attempts >= 5);
  end if;
end;
$function$;
revoke all on function public.work_zet_agenda(uuid, boolean) from public, anon, authenticated;
grant execute on function public.work_zet_agenda(uuid, boolean) to service_role;

-- Wat de app mag zien: alleen aan/uit en aantallen, geen inhoud.
create or replace function public.work_agenda_stand()
returns jsonb
language sql stable security definer set search_path to 'public', 'pg_temp'
as $function$
  select jsonb_build_object(
    'aan', coalesce((select s.agenda_aan from public.work_reminder_settings s where s.user_id = auth.uid()), false),
    'staat', (select count(*) from public.work_agenda_sync r where r.user_id = auth.uid() and r.status = 'ok'),
    'wacht', (select count(*) from public.work_agenda_sync r where r.user_id = auth.uid() and r.status <> 'ok' and r.attempts < 5),
    'mislukt', (select count(*) from public.work_agenda_sync r where r.user_id = auth.uid() and r.status <> 'ok' and r.attempts >= 5),
    'fout', (select coalesce(r.last_error, 'agenda_geen_antwoord') from public.work_agenda_sync r
      where r.user_id = auth.uid() and r.status <> 'ok' and (r.attempts >= 5 or r.last_error is not null)
      order by (r.attempts >= 5) desc, r.available_at desc limit 1))
$function$;
revoke all on function public.work_agenda_stand() from public, anon;
grant execute on function public.work_agenda_stand() to authenticated;

commit;
