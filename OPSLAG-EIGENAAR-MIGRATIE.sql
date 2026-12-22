-- 22 dec 2026: werkdocumenten en notitiefoto's alleen nog voor Remy's eigen account.
-- Signup staat open, dus "TO authenticated" zonder eigenaar-check betekende: elk zelfgemaakt
-- account kon erbij. Alleen de regel verandert; er wordt geen bestand aangeraakt.
-- notitie-fotos blijft een publieke bucket: bestaande fotolinks blijven werken.
ALTER POLICY authenticated_all_werkhub_docs ON storage.objects TO authenticated
  USING (bucket_id = 'werkhub-docs' AND auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid)
  WITH CHECK (bucket_id = 'werkhub-docs' AND auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid);
ALTER POLICY authenticated_all_notitie_fotos ON storage.objects TO authenticated
  USING (bucket_id = 'notitie-fotos' AND auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid)
  WITH CHECK (bucket_id = 'notitie-fotos' AND auth.uid() = '4bad6ad7-741a-4d54-abfd-60e102df10a3'::uuid);
