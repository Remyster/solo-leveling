-- Zet Outlook uit zonder iets te wissen. Taken, wachtrij en de extra kolommen blijven staan.
-- Meestal is de schakelaar in WerkHub > Instellingen genoeg.
-- VOLGORDE: 1. dit bestand  2. deze telling moet 0 zijn:
--   select count(*) from public.work_reminder_jobs where kind = 'outlook_blok' and status in ('pending','sending');
--   3. pas dan de oude functie en app. Ook als je v56 terugdraait (HERINNERING-TERUGDRAAIEN.sql): eerst dit bestand.
-- Anders kan een oude functie een openstaand blok via Resend mailen.
-- Werkt met de app en functie van v56: die gebruiken deze kolommen niet.
begin;
update public.work_reminder_settings set outlook_aan = false;
update public.work_reminder_jobs set status = 'cancelled' where kind = 'outlook_blok' and status in ('pending', 'sending');
commit;
