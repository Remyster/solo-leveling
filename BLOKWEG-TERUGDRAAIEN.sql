-- Terug naar v60 zonder iets te wissen. Zet Outlook uit; taken en blokken in Outlook blijven staan.
-- Volgorde: 1. dit bestand  2. werkhub-reminders en app van v60 (tag voor-v61)  3. OUTLOOK-MIGRATIE.sql opnieuw
-- (zet work_outlook_stand terug)  4. pas daarna de schakelaar weer aan.
-- Let op: v60 weet niet wat v61 verstuurd heeft. Blokken die al in Outlook staan kan hij dus nog een keer sturen:
-- zet bij die taken eerst het Outlook-vinkje uit. De klok mag zo blijven.
begin;
update public.work_reminder_settings set outlook_aan = false;
commit;
