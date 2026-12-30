-- Zet de Google-agenda uit zonder iets te wissen. Taken en de afspraken in Google blijven staan.
-- Meestal is de schakelaar in WerkHub > Instellingen genoeg. Daarna mogen oude functie en app terug:
-- die gebruiken deze tabel en kolom niet.
begin;
update public.work_reminder_settings set agenda_aan = false;
commit;
