-- Production prerequisite for Query Tracker soft deletion.
-- Apply through the normal Supabase migration process; this file is not a data migration.
-- It preserves related quotations, tasks, and activity rows by never deleting a crm_queries row.

BEGIN;

ALTER TABLE public.crm_queries
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id);

CREATE INDEX IF NOT EXISTS crm_queries_active_query_id_idx
  ON public.crm_queries (query_id)
  WHERE deleted_at IS NULL;

-- Existing direct deletion was permitted to legacy "admin" users. Query removal must
-- be reversible and restricted to the linked Super Admin model instead.
DROP POLICY IF EXISTS "Managers delete queries" ON public.crm_queries;
REVOKE DELETE ON public.crm_queries FROM authenticated;

DROP POLICY IF EXISTS "CRM users read explicit queries" ON public.crm_queries;
CREATE POLICY "CRM users read active explicit queries"
ON public.crm_queries FOR SELECT TO authenticated
USING (
  deleted_at IS NULL
  AND public.can_access_crm_query(data, owner_user_id)
);

DROP POLICY IF EXISTS "CRM users update explicit queries" ON public.crm_queries;
CREATE POLICY "CRM users update active explicit queries"
ON public.crm_queries FOR UPDATE TO authenticated
USING (
  deleted_at IS NULL
  AND public.can_access_crm_query(data, owner_user_id)
)
WITH CHECK (
  deleted_at IS NULL
  AND public.can_access_crm_query(data, owner_user_id)
);

CREATE OR REPLACE FUNCTION public.guard_crm_query_soft_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- A deleted Query is immutable through the client roles. Recovery, if ever
  -- approved, must be an explicit privileged operational procedure.
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Deleted CRM Queries cannot be modified through this workflow';
  END IF;

  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by THEN
    IF NOT public.is_linked_super_admin() THEN
      RAISE EXCEPTION 'Only a linked Super Admin can delete a CRM Query';
    END IF;
    IF NEW.deleted_at IS NULL OR NEW.deleted_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Soft deletion requires the current authenticated user';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.guard_crm_query_soft_delete() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_crm_query_soft_delete() FROM PUBLIC;

DROP TRIGGER IF EXISTS guard_crm_query_soft_delete ON public.crm_queries;
CREATE TRIGGER guard_crm_query_soft_delete
BEFORE UPDATE OF deleted_at, deleted_by ON public.crm_queries
FOR EACH ROW EXECUTE FUNCTION public.guard_crm_query_soft_delete();

CREATE OR REPLACE FUNCTION public.soft_delete_crm_query(p_query_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Only a linked Super Admin can delete a CRM Query';
  END IF;

  UPDATE public.crm_queries
  SET deleted_at = v_now,
      deleted_by = auth.uid(),
      updated_at = v_now,
      data = data || jsonb_build_object(
        'deleted_at', v_now::text,
        'deleted_by', auth.uid()::text
      )
  WHERE (id = p_query_id OR query_id = p_query_id)
    AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CRM Query was not found or was already deleted';
  END IF;

  RETURN true;
END;
$$;

ALTER FUNCTION public.soft_delete_crm_query(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.soft_delete_crm_query(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.soft_delete_crm_query(text) TO authenticated;

COMMIT;
