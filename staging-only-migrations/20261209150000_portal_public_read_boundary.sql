-- Staging-only: CRM → public Portal read boundary.
-- This migration is intentionally additive and must be executed as the
-- verified owner of crm_migration_test (supabase_admin), never production.
--
-- Browsers may read only the approved public payload. The full pricing matrix,
-- supplier costs, approval evidence and employee records remain private.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'crm_migration_test'
     OR current_user <> 'supabase_admin' THEN
    RAISE EXCEPTION 'STOP: Public Portal read migration is STAGING ONLY';
  END IF;
  IF to_regclass('public.portal_packages') IS NULL
     OR to_regclass('public.portal_package_prices') IS NULL
     OR to_regclass('public.portal_brochure_snapshots') IS NULL
     OR to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION 'STOP: Portal publication schema prerequisites missing';
  END IF;
END $$;

ALTER TABLE public.portal_packages ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='portal_packages'
      AND policyname='portal_published_payload_anon_read'
  ) THEN
    CREATE POLICY portal_published_payload_anon_read
      ON public.portal_packages
      FOR SELECT TO anon
      USING (publication_state='published');
  END IF;
END $$;

-- The anon reader needs the state column for its WHERE predicate, but gets
-- no programme identity, snapshot ID, banner private paths or pricing columns.
GRANT USAGE ON SCHEMA public TO anon, service_role;
REVOKE ALL ON public.portal_packages FROM anon;
GRANT SELECT (id,slug,current_revision,public_payload,publication_state)
  ON public.portal_packages TO anon;

-- Keep protected Edge functions able to persist and read their own records.
-- No grant on private tables is given to anon or authenticated.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portal_b2b_agents,
  public.portal_brochure_snapshots, public.portal_packages,
  public.portal_package_prices, public.portal_package_revisions
  TO service_role;

-- Public package banners are deliberately separate from ORIGINAL review PDFs.
INSERT INTO storage.buckets
  (id,name,public,file_size_limit,allowed_mime_types)
VALUES
  ('portal-package-banners-public','portal-package-banners-public',
   true,5242880,ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id='portal-package-banners-public' AND public IS TRUE
      AND (file_size_limit IS NULL OR file_size_limit >= 5242880)
  ) THEN RAISE EXCEPTION 'STOP: Public banner bucket exists but is not configured as public / 5MiB'; END IF;
END $$;
COMMIT;

NOTIFY pgrst, 'reload schema';
