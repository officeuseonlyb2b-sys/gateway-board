-- Direct publication is an explicitly authorised EMP business workflow.
-- Previously public.portal_packages.approved_snapshot_id was the *only*
-- permitted path to publication. Verified saved brochure_versions remain
-- mandatory, but independent review is optional under direct publishing.
--
-- This migration does NOT disable RLS, remove foreign keys, permit anonymous
-- writes, or change existing published package content/prices.
BEGIN;
ALTER TABLE public.portal_packages
  ALTER COLUMN approved_snapshot_id DROP NOT NULL;
COMMENT ON COLUMN public.portal_packages.approved_snapshot_id IS
  'NULL only for direct publication by an authenticated active CRM employee; the protected Edge Function verifies the exact saved brochure_version hash, Programme, routing and selling-price scenarios. Non-NULL indicates legacy independently approved snapshot publication.';
COMMIT;
