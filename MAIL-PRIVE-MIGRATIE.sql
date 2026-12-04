-- WerkHub v49: originele mail privé bewaren bij een taak. Al uitgevoerd op project B
-- (migratie werkhub_mail_prive_opslag).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('werkhub-mail', 'werkhub-mail', false, 26214400, array['application/octet-stream'])
on conflict (id) do nothing;

drop policy if exists werkhub_mail_eigenaar on storage.objects;
create policy werkhub_mail_eigenaar on storage.objects for all to authenticated
  using (bucket_id = 'werkhub-mail' and auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid)
  with check (bucket_id = 'werkhub-mail' and auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid);

alter table public.work_tasks add column if not exists mails jsonb not null default '[]'::jsonb;
