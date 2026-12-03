-- WerkHub v46: open veld in Team met reactie. Eén rij per vraag + reactie + voorstellen.
-- Al uitgevoerd op project B (migratie werkhub_team_gesprek).
create table if not exists public.work_team_gesprek (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  vraag text not null check (length(vraag) <= 4000),
  antwoord text not null default '' check (length(antwoord) <= 8000),
  voorstellen jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.work_team_gesprek enable row level security;
drop policy if exists eigenaar_only on public.work_team_gesprek;
create policy eigenaar_only on public.work_team_gesprek for all to authenticated
  using (auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid)
  with check (auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid);
create index if not exists work_team_gesprek_created on public.work_team_gesprek (created_at desc);
