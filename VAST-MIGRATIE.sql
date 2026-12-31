-- WerkHub v63: van een vaste taak met Outlook-blok staan ook de komende 4 weken in Outlook (elke dag: 1 week).
-- Volgorde: BLOKWEG-MIGRATIE.sql (al gedaan) > dit bestand > app. De serverfunctie en het Google-script veranderen niet.
-- Vervangt alleen twee functies; raakt geen taken of tabellen aan. Mag twee keer. Terugdraaien: VAST-TERUGDRAAIEN.sql.
begin;

create or replace function public.work_blok_gewenst()
returns table (task_id uuid, begin_op text, eind_op text, naam text, moment timestamptz, gewijzigd timestamptz)
language sql stable set search_path to 'public', 'pg_temp'
as $function$
  with recursive taak as (
    select t.id, t.team_id, t.deadline, t.begin_tijd, t.eind_tijd, t.herhaling,
      coalesce(t.ritme_datum, t.deadline) as ritme,
      btrim(left(btrim(regexp_replace(coalesce(t.outlook_naam, ''), '[|\s]+', ' ', 'g')), 60)) as n,
      coalesce(t.updated_at, t.created_at) as gewijzigd,
      (now() at time zone 'Europe/Amsterdam')::date as vandaag
    from public.work_tasks t
    where t.outlook_blok and t.project = 'pwn' and t.status <> 'klaar' and t.deadline is not null and t.begin_tijd is not null
  ), ritme(id, dag) as (
    -- Zelfde stappen als volgendeDeadline() in js/projecten.js, ook aan het eind van een maand.
    -- Bij een oude datum meteen naar nu springen; een maand moet stap voor stap (31 jan wordt 3 mrt).
    select id, case herhaling
      when 'dagelijks' then ritme + greatest(0, vandaag - ritme)
      when 'wekelijks' then ritme + 7 * greatest(0, (vandaag - ritme) / 7)
      when 'tweewekelijks' then ritme + 14 * greatest(0, (vandaag - ritme) / 14)
      else ritme end
    from taak where herhaling in ('dagelijks', 'wekelijks', 'tweewekelijks', 'maandelijks') and isfinite(ritme)
    union all
    select r.id, v.dag from ritme r join taak t on t.id = r.id
    cross join lateral (select case t.herhaling when 'dagelijks' then r.dag + 1 when 'wekelijks' then r.dag + 7
      when 'tweewekelijks' then r.dag + 14
      else (date_trunc('month', r.dag) + interval '1 month')::date + extract(day from r.dag)::int - 1 end as dag) v
    where v.dag <= t.vandaag + case t.herhaling when 'dagelijks' then 7 else 28 end
  ), dagen as (
    select id, deadline as dag from taak
    union
    select r.id, r.dag from ritme r join taak t on t.id = r.id where r.dag > t.deadline and r.dag > t.ritme and r.dag >= t.vandaag
  )
  select t.id, to_char(d.dag + t.begin_tijd, 'YYYY-MM-DD HH24:MI'),
    to_char(case when t.eind_tijd > t.begin_tijd then d.dag + t.eind_tijd else d.dag + t.begin_tijd + interval '1 hour' end, 'YYYY-MM-DD HH24:MI'),
    case when t.team_id is not null or t.n = '' or lower(t.n) = 'bezet' then 'Bezet' else t.n end,
    (d.dag + t.begin_tijd) at time zone 'Europe/Amsterdam', t.gewijzigd
  from dagen d join taak t on t.id = d.id
$function$;
revoke all on function public.work_blok_gewenst() from public, anon, authenticated;
grant execute on function public.work_blok_gewenst() to service_role;

create or replace function public.work_claim_blok(p_user_id uuid, p_task_id uuid default null)
returns table (id uuid, actie text, begin_op text, eind_op text, naam text, titel text, waar text, notitie text)
language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
#variable_conflict use_column
declare v_ruimte boolean;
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

  -- Power Automate mist soms een mail als er veel tegelijk komen. De latere keren van een vaste taak gaan daarom
  -- rustig: hooguit drie per minuut. De eerstvolgende keer gaat altijd meteen. De klok pakt elke minuut de rest.
  select count(*) < 3 into v_ruimte from public.work_outlook_blok r where r.user_id = p_user_id
    and ((r.status = 'staat' and r.sent_at > now() - interval '50 seconds')
      or (r.status = 'verwijderd' and r.available_at > now() + interval '4 minutes 10 seconds'));

  return query
  with kandidaat as (
    select r.id from public.work_outlook_blok r
    where r.user_id = p_user_id and r.status in ('zet', 'weg') and not r.onzeker and not r.bezig
      and r.available_at <= now() and r.moment > now()
      and (v_ruimte or not exists (select 1 from public.work_outlook_blok e
        where e.task_id = r.task_id and e.moment > now() and e.moment < r.moment))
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

commit;
