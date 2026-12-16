-- Compatibility guard for the existing shared master-state row.
--
-- This migration is intentionally additive: it neither rewrites nor deletes
-- the historical JSON catalogue. If a legacy Option B runtime has not yet
-- received the original app_master_state migration, it securely bootstraps
-- just that table and its timestamp trigger. It deliberately does not import
-- the original broad authenticated-write policies.

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_master_state (
  id text PRIMARY KEY,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  rev text,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.app_master_state_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.app_master_state_touch_updated_at() FROM PUBLIC, anon, authenticated;
-- Keep any legacy timestamp trigger intact; this private compatibility trigger
-- supplies timestamp behavior only for a freshly bootstrapped table.
DROP TRIGGER IF EXISTS app_master_state_compatibility_touch ON public.app_master_state;
CREATE TRIGGER app_master_state_compatibility_touch
  BEFORE UPDATE ON public.app_master_state
  FOR EACH ROW EXECUTE FUNCTION public.app_master_state_touch_updated_at();

DO $$
BEGIN
  IF to_regclass('public.crm_employees') IS NULL THEN
    RAISE EXCEPTION 'Missing required table public.crm_employees';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_type t ON t.oid=a.atttypid
    WHERE n.nspname='public' AND c.relname='crm_employees' AND a.attname='id'
      AND NOT a.attisdropped AND t.typname='text'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_type t ON t.oid=a.atttypid
    WHERE n.nspname='public' AND c.relname='crm_employees' AND a.attname='data'
      AND NOT a.attisdropped AND t.typname='jsonb'
  ) THEN
    RAISE EXCEPTION 'public.crm_employees must have text id and jsonb data columns';
  END IF;
END
$$;

-- The verified routing-registry prerequisite migration defines these helpers.
-- Include their same narrow contracts here so this consolidated migration can
-- repair an older Option B schema without applying legacy broad access rules.
CREATE OR REPLACE FUNCTION public.is_linked_super_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.crm_employees employee
    WHERE employee.data->>'auth_user_id'=auth.uid()::text
      AND employee.data->>'role'='Super Admin'
      AND employee.data->>'active'='true'
      AND employee.data->>'account_status'='Active'
      AND coalesce(employee.data->>'employee_status','')<>'Exited'
  )
$$;
ALTER FUNCTION public.is_linked_super_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_linked_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_linked_super_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_linked_costing_master_reader()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.crm_employees employee
    WHERE employee.data->>'auth_user_id'=auth.uid()::text
      AND employee.data->>'active'='true'
      AND employee.data->>'account_status'='Active'
      AND coalesce(employee.data->>'employee_status','')<>'Exited'
      AND lower(btrim(employee.data->>'role')) IN ('super admin','sales manager','senior sales executive','sales executive')
  )
$$;
ALTER FUNCTION public.is_linked_costing_master_reader() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_linked_costing_master_reader() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_linked_costing_master_reader() TO authenticated, service_role;

ALTER TABLE public.app_master_state ENABLE ROW LEVEL SECURITY;

-- Privileges permit PostgREST to reach the table; RLS below makes every
-- mutation Super-Admin-only.  Do not revoke DML here: the established
-- authorised browser write path uses the authenticated database role.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_master_state TO authenticated;

-- These permissive policies make a fresh secure bootstrap usable. On older
-- databases the legacy permissive policies can remain; the restrictive guard
-- below still intersects every request.
DROP POLICY IF EXISTS app_master_state_authorized_read ON public.app_master_state;
CREATE POLICY app_master_state_authorized_read
  ON public.app_master_state FOR SELECT TO authenticated
  USING (public.is_linked_costing_master_reader());

DROP POLICY IF EXISTS app_master_state_authorized_insert ON public.app_master_state;
CREATE POLICY app_master_state_authorized_insert
  ON public.app_master_state FOR INSERT TO authenticated
  WITH CHECK (public.is_linked_super_admin());

DROP POLICY IF EXISTS app_master_state_authorized_update ON public.app_master_state;
CREATE POLICY app_master_state_authorized_update
  ON public.app_master_state FOR UPDATE TO authenticated
  USING (public.is_linked_super_admin())
  WITH CHECK (public.is_linked_super_admin());

DROP POLICY IF EXISTS app_master_state_authorized_delete ON public.app_master_state;
CREATE POLICY app_master_state_authorized_delete
  ON public.app_master_state FOR DELETE TO authenticated
  USING (public.is_linked_super_admin());

DROP POLICY IF EXISTS app_master_state_compatible_read ON public.app_master_state;
CREATE POLICY app_master_state_compatible_read
  ON public.app_master_state AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.is_linked_costing_master_reader());

DROP POLICY IF EXISTS app_master_state_compatible_insert ON public.app_master_state;
CREATE POLICY app_master_state_compatible_insert
  ON public.app_master_state AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.is_linked_super_admin());

DROP POLICY IF EXISTS app_master_state_compatible_update ON public.app_master_state;
CREATE POLICY app_master_state_compatible_update
  ON public.app_master_state AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.is_linked_super_admin())
  WITH CHECK (public.is_linked_super_admin());

DROP POLICY IF EXISTS app_master_state_compatible_delete ON public.app_master_state;
CREATE POLICY app_master_state_compatible_delete
  ON public.app_master_state AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.is_linked_super_admin());

COMMIT;
