-- No destructive reconciliation is performed. Audit any existing duplicates
-- before enabling this guard on the authoritative Portal database.
-- The edge publisher also checks slug and saved-itinerary identity BEFORE upload.
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.portal_packages
    WHERE slug IS NOT NULL
    GROUP BY slug
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'STOP: duplicate portal_packages.slug values already exist; reconcile them manually before adding uniqueness';
  END IF;
END
$$;

-- Prevent concurrent publish requests from creating two live package rows
-- for the same stable, normalized package code.
CREATE UNIQUE INDEX IF NOT EXISTS portal_packages_slug_identity_uidx
ON public.portal_packages (slug)
WHERE slug IS NOT NULL;

COMMIT;
