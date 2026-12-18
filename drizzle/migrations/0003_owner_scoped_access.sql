ALTER TABLE public.invoices ADD COLUMN user_id uuid DEFAULT auth.uid();
ALTER TABLE public.materials ADD COLUMN user_id uuid DEFAULT auth.uid();

UPDATE public.invoices SET user_id = '9af0578a-6483-427b-a4b2-f9d8c51c5b2b' WHERE user_id IS NULL;
UPDATE public.materials SET user_id = '9af0578a-6483-427b-a4b2-f9d8c51c5b2b' WHERE user_id IS NULL;

ALTER TABLE public.invoices ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE public.materials ALTER COLUMN user_id SET NOT NULL;

CREATE INDEX invoices_user_id_date_idx ON public.invoices (user_id, invoice_date DESC);
CREATE INDEX materials_user_id_created_idx ON public.materials (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS invoice_items_invoice_id_idx ON public.invoice_items (invoice_id);
CREATE INDEX IF NOT EXISTS materials_invoice_id_idx ON public.materials (invoice_id);
CREATE INDEX IF NOT EXISTS invoices_file_path_idx ON public.invoices (file_path);
CREATE INDEX IF NOT EXISTS materials_image_path_idx ON public.materials (image_path);

DROP POLICY IF EXISTS "owners manage invoices" ON public.invoices;
DROP POLICY IF EXISTS "owners manage materials" ON public.materials;
DROP POLICY IF EXISTS "owners manage invoice items" ON public.invoice_items;

CREATE POLICY "owners manage invoices" ON public.invoices
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "owners manage materials" ON public.materials
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "owners manage invoice items" ON public.invoice_items
  FOR ALL TO authenticated
  USING (invoice_id IN (select id from public.invoices where user_id = (select auth.uid())))
  WITH CHECK (invoice_id IN (select id from public.invoices where user_id = (select auth.uid())));

DROP POLICY IF EXISTS "authenticated read invoice docs" ON storage.objects;
DROP POLICY IF EXISTS "authenticated upload docs" ON storage.objects;
DROP POLICY IF EXISTS "authenticated update docs" ON storage.objects;
DROP POLICY IF EXISTS "authenticated delete docs" ON storage.objects;

CREATE POLICY "owners read ledger files" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('invoice-docs','material-images')
    AND (
      owner_id = (select auth.uid()::text)
      OR (bucket_id = 'invoice-docs' AND name IN (select file_path from public.invoices where user_id = (select auth.uid()) and file_path is not null))
      OR (bucket_id = 'material-images' AND name IN (select image_path from public.materials where user_id = (select auth.uid()) and image_path is not null))
    )
  );

CREATE POLICY "owners upload ledger files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id IN ('invoice-docs','material-images') AND owner_id = (select auth.uid()::text));

CREATE POLICY "owners update ledger files" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id IN ('invoice-docs','material-images') AND owner_id = (select auth.uid()::text))
  WITH CHECK (bucket_id IN ('invoice-docs','material-images') AND owner_id = (select auth.uid()::text));

CREATE POLICY "owners delete ledger files" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id IN ('invoice-docs','material-images') AND owner_id = (select auth.uid()::text));