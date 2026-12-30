-- Zet Outlook uit zonder iets te wissen. Taken, wachtrij en de extra kolommen blijven staan.
-- Meestal is de schakelaar in WerkHub > Instellingen genoeg.
-- Werkt met de app en functie van v56: die gebruiken deze kolommen niet.
begin;
update public.work_reminder_settings set outlook_aan = false;
update public.work_reminder_jobs set status = 'cancelled' where kind = 'outlook_blok' and status in ('pending', 'sending');
commit;
