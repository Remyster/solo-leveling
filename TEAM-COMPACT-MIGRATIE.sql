-- Team compact (v50): naast moment/afspraak/notitie ook 'vraag' en 'idee'.
-- Alleen de checks worden ruimer; er wordt geen bestaande rij gewijzigd of gewist.
alter table public.work_team drop constraint if exists work_team_soort_check;
alter table public.work_team add constraint work_team_soort_check
  check (soort = any (array['moment','afspraak','notitie','vraag','idee']));

alter table public.work_team drop constraint if exists work_team_kind_status;
alter table public.work_team add constraint work_team_kind_status check (
  (soort = 'moment'   and status = any (array['idee','afstemmen','gepland','afgerond'])) or
  (soort = 'afspraak' and status = any (array['nog_te_bevestigen','bevestigd','vervallen'])) or
  (soort = 'notitie'  and status = any (array['open','afgerond'])) or
  (soort = 'vraag'    and status = any (array['open','afgerond'])) or
  (soort = 'idee'     and status = any (array['open','afgerond']))
);

-- De 6 basisvragen mogen nu als gewone vraag bestaan (nog steeds hooguit één per sleutel).
alter table public.work_team drop constraint if exists work_team_seed_kind;
alter table public.work_team add constraint work_team_seed_kind check (
  seed_key is null or (soort = any (array['afspraak','vraag'])
    and seed_key = any (array['budget','kosten','werktijd','privacy','praktisch','contact']))
);
