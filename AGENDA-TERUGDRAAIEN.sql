-- Zet de Google-agenda uit zonder iets te wissen. Taken en de afspraken in Google blijven staan.
-- Meestal is de schakelaar in WerkHub > Instellingen genoeg. Daarna mogen oude functie en app terug:
-- die gebruiken deze tabel en kolom niet. Laat de nieuwe werkhub-agenda wel staan: die houdt de
-- afspraken die nog in Google staan van Vandaag af, anders zie je die taken dubbel.
begin;
update public.work_reminder_settings set agenda_aan = false;
commit;
