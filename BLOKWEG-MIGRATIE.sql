-- WerkHub v61: Outlook-blokken gaan mee als je een taak verzet, verandert, afvinkt of weggooit.
-- Volgorde: OUTLOOK-MIGRATIE.sql en AGENDA-MIGRATIE.sql (al gedaan) > dit bestand > werkhub-reminders > app > Google-script.
-- Na VAST-MIGRATIE.sql niet meer los draaien, of daarna VAST-MIGRATIE.sql opnieuw: hier staan de oude functies in.
-- Raakt geen taken aan. Mag twee keer uitgevoerd worden. Terugdraaien: BLOKWEG-TERUGDRAAIEN.sql.
-- LET OP: de klok leest hierna ook work_outlook_blok, work_agenda_sync en work_blok_gewenst(). Gooi die nooit weg zonder
-- eerst de klok terug te zetten, anders stoppen ook de herinneringen.
begin;

-- Eén regel per blok dat in Outlook staat of moet komen, precies zoals het verstuurd is.
-- Bewust geen foreign key naar work_tasks: na weggooien moet het blok nog opgeruimd worden.
create table if not exists public.work_outlook_blok (
  id uuid primary key default gen_random_uuid(),   -- nummer van de mail bij het Google-script
  user_id uuid not null,
  task_id uuid not null,
  begin_op text not null, eind_op text not null, naam text not null, -- Nederlandse tijd, zoals in de mail
  moment timestamptz not null,
  status text not null default 'zet' check (status in ('zet','staat','weg','verwijderd')), -- moet erin / verstuurd / moet weg / weghaalmail verstuurd
  bezig boolean not null default false,
  misschien boolean not null default false,        -- kan al verstuurd zijn, ook al kwam er geen antwoord
  onzeker boolean not null default false,          -- halverwege gestopt: niet gokken, Remy kijkt zelf
  attempts int not null default 0,
  available_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error text,
  unique (task_id, begin_op, eind_op, naam)
);
alter table public.work_outlook_blok enable row level security;
-- Geen policies: alleen de server komt erbij.
revoke all on public.work_outlook_blok from public, anon, authenticated;
grant select, insert, update, delete on public.work_outlook_blok to service_role;

-- Zo hoort het blok van een taak eruit te zien. Eén plek, gebruikt door de overgang en het ophalen.
create or replace function public.work_blok_gewenst()
returns table (task_id uuid, begin_op text, eind_op text, naam text, moment timestamptz, gewijzigd timestamptz)
language sql stable set search_path to 'public', 'pg_temp'
as $function$
  select x.id, to_char(x.b, 'YYYY-MM-DD HH24:MI'), to_char(x.e, 'YYYY-MM-DD HH24:MI'),
    case when x.team_id is not null or x.n = '' or lower(x.n) = 'bezet' then 'Bezet' else x.n end,
    x.b at time zone 'Europe/Amsterdam', x.gewijzigd
  from (
    select t.id, t.team_id, t.deadline + t.begin_tijd as b,
      case when t.eind_tijd > t.begin_tijd then t.deadline + t.eind_tijd else t.deadline + t.begin_tijd + interval '1 hour' end as e,
      btrim(left(btrim(regexp_replace(coalesce(t.outlook_naam, ''), '[|\s]+', ' ', 'g')), 60)) as n,
      coalesce(t.updated_at, t.created_at) as gewijzigd
    from public.work_tasks t
    where t.outlook_blok and t.project = 'pwn' and t.status <> 'klaar' and t.deadline is not null and t.begin_tijd is not null
  ) x
$function$;
revoke all on function public.work_blok_gewenst() from public, anon, authenticated;
grant execute on function public.work_blok_gewenst() to service_role;

-- De serverfunctie van v60 vraagt hiermee zijn mails op. Vanaf nu krijgt hij niets meer, zodat er tussen dit
-- bestand en de nieuwe serverfunctie geen blok dubbel verstuurd wordt. OUTLOOK-MIGRATIE.sql zet hem terug.
create or replace function public.work_claim_outlook(p_user_id uuid, p_task_id uuid default null)
returns setof public.work_reminder_jobs
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$ begin return; end; $function$;
revoke all on function public.work_claim_outlook(uuid, uuid) from public, anon, authenticated;
grant execute on function public.work_claim_outlook(uuid, uuid) to service_role;

-- Overgang: wat al verstuurd is en nog moet komen. Einde en naam komen uit de taak zoals die nu is.
-- Misschien verstuurd (geen antwoord, of net bezig) gaat mee als onzeker: dan kijkt Remy zelf.
insert into public.work_outlook_blok (user_id, task_id, begin_op, eind_op, naam, moment, status, misschien, onzeker, last_error, sent_at)
select j.user_id, t.id, to_char(t.deadline + t.begin_tijd, 'YYYY-MM-DD HH24:MI'),
  to_char(case when t.eind_tijd > t.begin_tijd then t.deadline + t.eind_tijd else t.deadline + t.begin_tijd + interval '1 hour' end, 'YYYY-MM-DD HH24:MI'),
  case when t.team_id is not null or n.n = '' or lower(n.n) = 'bezet' then 'Bezet' else n.n end,
  j.due_at, case when j.status = 'sent' then 'staat' else 'zet' end, true, j.status <> 'sent',
  case when j.status <> 'sent' then 'outlook_onzeker' end, j.sent_at
from public.work_reminder_jobs j
join public.work_tasks t on t.id = j.task_id
cross join lateral (select btrim(left(btrim(regexp_replace(coalesce(t.outlook_naam, ''), '[|\s]+', ' ', 'g')), 60)) as n) n
where j.kind = 'outlook_blok' and j.due_at > now() and j.last_error is distinct from 'overgenomen_v61'
  and (j.status in ('sent', 'sending') or j.last_error in ('outlook_onzeker', 'outlook_geen_antwoord'))
  and t.deadline is not null and t.begin_tijd is not null
  and (t.deadline + t.begin_tijd) at time zone 'Europe/Amsterdam' = j.due_at
  and not exists (select 1 from public.work_outlook_blok b where b.task_id = t.id and b.moment = j.due_at and b.status <> 'verwijderd')
-- Alleen na v61 > v60 > v61: v60 kan een eerder weggehaald blok er weer in hebben gezet.
on conflict (task_id, begin_op, eind_op, naam) do update set status = excluded.status, misschien = excluded.misschien,
  onzeker = excluded.onzeker, last_error = excluded.last_error, sent_at = excluded.sent_at, attempts = 0
  where work_outlook_blok.status = 'verwijderd';
-- De oude wachtrij doet hierna niet meer mee.
update public.work_reminder_jobs set status = 'cancelled' where kind = 'outlook_blok' and status in ('pending', 'sending');
update public.work_reminder_jobs set last_error = 'overgenomen_v61' where kind = 'outlook_blok';

-- Vergelijkt je taken met de blokken en geeft de ene mail terug die nu weg moet.
-- p_task_id: net zelf opgeslagen, die mag meteen. Al het andere wacht 30 seconden, dan is Ongedaan op tijd.
create or replace function public.work_claim_blok(p_user_id uuid, p_task_id uuid default null)
returns table (id uuid, actie text, begin_op text, eind_op text, naam text, titel text, waar text, notitie text)
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
#variable_conflict use_column
begin
  perform pg_advisory_xact_lock(hashtextextended('work_claim_blok:' || p_user_id::text, 0));
  if not exists (select 1 from public.work_reminder_settings s where s.user_id = p_user_id and s.outlook_aan) then return; end if;

  -- Wat begonnen is laten we met rust. Verstuurde regels blijven nog een dag voor de app.
  delete from public.work_outlook_blok r where r.user_id = p_user_id and r.moment <= now()
    and (r.status <> 'staat' or r.moment < now() - interval '1 day') and not (r.bezig and r.available_at > now());

  -- Een poging zonder antwoord kan toch gelukt zijn.
  update public.work_outlook_blok r set bezig = false, misschien = true,
    available_at = case when r.attempts >= 5 then now() + interval '3 hours' else r.available_at end
  where r.user_id = p_user_id and r.bezig and r.available_at <= now();

  -- Hoort niet meer in Outlook. Nooit verstuurd: vergeten.
  delete from public.work_outlook_blok r
  where r.user_id = p_user_id and r.status = 'zet' and not r.misschien and not r.bezig
    and not exists (select 1 from public.work_blok_gewenst() g
      where g.task_id = r.task_id and g.begin_op = r.begin_op and g.eind_op = r.eind_op and g.naam = r.naam);
  -- (Misschien) wel verstuurd: weghalen. Niet binnen 5 minuten na het versturen, anders kan de
  -- weghaalmail eerder verwerkt worden dan het blok zelf.
  update public.work_outlook_blok r set status = 'weg', attempts = 0, onzeker = false, last_error = null,
    available_at = greatest(now() + case when r.task_id = p_task_id then interval '0' else interval '30 seconds' end,
      coalesce(r.sent_at, now()) + interval '5 minutes')
  where r.user_id = p_user_id and r.status in ('zet', 'staat') and not r.bezig and r.moment > now()
    and not exists (select 1 from public.work_blok_gewenst() g
      where g.task_id = r.task_id and g.begin_op = r.begin_op and g.eind_op = r.eind_op and g.naam = r.naam);
  -- Teruggezet of Ongedaan voordat de weghaalmail weg was.
  update public.work_outlook_blok r set status = case when r.sent_at is null then 'zet' else 'staat' end, available_at = now()
  where r.user_id = p_user_id and r.status = 'weg' and r.attempts = 0 and not r.bezig
    and exists (select 1 from public.work_blok_gewenst() g
      where g.task_id = r.task_id and g.begin_op = r.begin_op and g.eind_op = r.eind_op and g.naam = r.naam);

  -- Net weggehaald en toch weer nodig: pas na 5 minuten opnieuw sturen, met een nieuw nummer. Anders kan de
  -- weghaalmail het nieuwe blok nog raken.
  update public.work_outlook_blok r set id = gen_random_uuid(), status = 'zet', available_at = now()
  where r.user_id = p_user_id and r.status = 'verwijderd' and r.available_at <= now() and r.moment > now()
    and exists (select 1 from public.work_blok_gewenst() g
      where g.task_id = r.task_id and g.begin_op = r.begin_op and g.eind_op = r.eind_op and g.naam = r.naam);
  -- De rest blijft tot de begintijd staan: Power Automate mist soms een mail, dan kan Remy hem nog eens sturen.

  insert into public.work_outlook_blok (user_id, task_id, begin_op, eind_op, naam, moment)
  select p_user_id, g.task_id, g.begin_op, g.eind_op, g.naam, g.moment from public.work_blok_gewenst() g
  where g.moment > now() and (g.task_id = p_task_id or g.gewijzigd < now() - interval '30 seconds')
  on conflict do nothing;

  return query
  with kandidaat as (
    select r.id from public.work_outlook_blok r
    where r.user_id = p_user_id and r.status in ('zet', 'weg') and not r.onzeker and not r.bezig
      and r.available_at <= now() and r.moment > now()
    order by r.attempts, (r.task_id = p_task_id) desc nulls last, r.moment limit 1
  ), bij as (
    update public.work_outlook_blok r set bezig = true, attempts = r.attempts + 1, available_at = now() + interval '5 minutes'
    from kandidaat k where r.id = k.id returning r.id, r.status, r.begin_op, r.eind_op, r.naam, r.task_id
  )
  select b.id, b.status, b.begin_op, b.eind_op, b.naam, t.titel, t.waar, t.notitie
  from bij b left join public.work_tasks t on t.id = b.task_id;
end;
$function$;
revoke all on function public.work_claim_blok(uuid, uuid) from public, anon, authenticated;
grant execute on function public.work_claim_blok(uuid, uuid) to service_role;

-- Uitkomst van één mail. p_fout leeg = verstuurd.
create or replace function public.work_klaar_blok(p_id uuid, p_actie text, p_fout text default null)
returns void
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
begin
  if p_fout is null and p_actie = 'weg' then
    update public.work_outlook_blok set status = 'verwijderd', bezig = false, misschien = false, attempts = 0,
      sent_at = null, last_error = null, available_at = now() + interval '5 minutes' where id = p_id and status = 'weg';
  elsif p_fout is null then
    update public.work_outlook_blok set status = 'staat', bezig = false, misschien = true, attempts = 0,
      sent_at = now(), available_at = now(), last_error = null where id = p_id and status = 'zet';
  else
    update public.work_outlook_blok set bezig = false, last_error = left(p_fout, 60),
      onzeker = p_fout = 'outlook_onzeker',
      misschien = misschien or p_fout in ('outlook_onzeker', 'outlook_geen_antwoord',
        'outlook_ongeldig_verzoek', 'outlook_geweigerd', 'delivery_failed'),
      -- Na vijf keer niet opgeven maar rustiger: elke 3 uur. De app toont dan een melding.
      available_at = now() + case when attempts >= 5 then interval '3 hours' else attempts * interval '3 minutes' end
    where id = p_id and status = p_actie;
  end if;
end;
$function$;
revoke all on function public.work_klaar_blok(uuid, text, text) from public, anon, authenticated;
grant execute on function public.work_klaar_blok(uuid, text, text) to service_role;

-- "Opnieuw sturen": Remy zag dat het blok niet (of nog wel) in Outlook staat. Nieuw nummer, dus een nieuwe mail.
create or replace function public.work_blok_opnieuw(p_user_id uuid, p_id uuid)
returns boolean
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
begin
  update public.work_outlook_blok set id = gen_random_uuid(), status = case when status in ('weg', 'verwijderd') then 'weg' else 'zet' end,
    attempts = 0, onzeker = false, last_error = null, available_at = now()
  where id = p_id and user_id = p_user_id and moment > now() and not bezig
    -- Staat de taak er intussen weer zo in, dan komt het nieuwe blok vanzelf.
    and not (status = 'verwijderd' and exists (select 1 from public.work_blok_gewenst() g
      where g.task_id = work_outlook_blok.task_id and g.begin_op = work_outlook_blok.begin_op
        and g.eind_op = work_outlook_blok.eind_op and g.naam = work_outlook_blok.naam))
    -- Een andere taak heeft precies zo'n blok: een tweede weghaalmail zou dat raken.
    and not (status = 'verwijderd' and exists (select 1 from public.work_outlook_blok a
      where a.user_id = p_user_id and a.id <> p_id and a.status in ('zet', 'staat')
        and a.begin_op = work_outlook_blok.begin_op and a.eind_op = work_outlook_blok.eind_op and a.naam = work_outlook_blok.naam));
  return found;
end;
$function$;
revoke all on function public.work_blok_opnieuw(uuid, uuid) from public, anon, authenticated;
grant execute on function public.work_blok_opnieuw(uuid, uuid) to service_role;

-- Wat de app mag zien. blokken: zelfde vorm als in v57. weg: oude blokken die niet weg willen.
-- weggehaald: de laatste tien weghaalmails, voor als Power Automate er een miste.
create or replace function public.work_outlook_stand()
returns jsonb
language sql stable security definer set search_path to 'public', 'pg_temp'
as $function$
  select jsonb_build_object(
    'aan', coalesce((select s.outlook_aan from public.work_reminder_settings s where s.user_id = auth.uid()), false),
    'blokken', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'taak', r.task_id, 'voor', r.moment, 'fout', r.last_error,
        'status', case when r.status = 'staat' then 'sent' when r.onzeker or r.attempts >= 5 then 'failed' else 'pending' end))
      from public.work_outlook_blok r where r.user_id = auth.uid() and r.status not in ('weg', 'verwijderd')), '[]'::jsonb),
    'weg', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'begin', r.begin_op, 'naam', r.naam, 'fout', r.last_error) order by r.moment)
      from public.work_outlook_blok r where r.user_id = auth.uid() and r.status = 'weg' and r.moment > now()
        and (r.onzeker or r.attempts >= 5)), '[]'::jsonb),
    'weggehaald', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'begin', r.begin_op, 'naam', r.naam) order by r.available_at desc)
      from (select * from public.work_outlook_blok b where b.user_id = auth.uid() and b.status = 'verwijderd' and b.moment > now()
        order by b.available_at desc limit 10) r), '[]'::jsonb))
$function$;
revoke all on function public.work_outlook_stand() from public, anon;
grant execute on function public.work_outlook_stand() to authenticated;

-- De klok roept de server ook buiten het kwartier aan als er een blok of agenda-afspraak klaarstaat.
do $do$ begin
  if to_regclass('cron.job') is not null then
    perform cron.alter_job(
      job_id := (select jobid from cron.job where jobname = 'werkhub-reminders-every-minute'),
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
      and due_at <= now() and available_at <= now() and attempts < 5)
    or exists (select 1 from public.work_outlook_blok b join public.work_reminder_settings s on s.user_id = b.user_id and s.outlook_aan
      where not b.onzeker and b.available_at <= now() and b.moment > now() and (b.status in ('zet','weg')
        or (b.status = 'verwijderd' and exists (select 1 from public.work_blok_gewenst() g
          where g.task_id = b.task_id and g.begin_op = b.begin_op and g.eind_op = b.eind_op and g.naam = b.naam))))
    or exists (select 1 from public.work_agenda_sync a join public.work_reminder_settings s on s.user_id = a.user_id and s.agenda_aan
      where a.status <> 'ok' and a.hash is null and a.available_at <= now());
  $cron$);
  end if;
end $do$;

commit;
