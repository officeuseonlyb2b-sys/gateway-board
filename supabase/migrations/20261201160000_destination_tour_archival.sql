-- Review-only proposal: audited, reversible Tour archive; NOT authorized for live deployment.
-- Keeps relational IDs, Tour Code aliases/history, quotations and Hotel catalog untouched.
BEGIN;

ALTER TABLE public.destination_tours
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid,
  ADD COLUMN IF NOT EXISTS archived_reason text;
CREATE INDEX IF NOT EXISTS destination_tours_archive_city_idx
  ON public.destination_tours(city_id, archived_at);

CREATE TABLE IF NOT EXISTS public.destination_tour_archive_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('archive','restore')),
  scope_destination_id text NOT NULL,
  actor_id uuid NOT NULL,
  tour_ids text[] NOT NULL,
  reason text,
  before_tours jsonb NOT NULL,
  after_tours jsonb NOT NULL,
  rev_before text NOT NULL,
  rev_after text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.destination_tour_archive_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.destination_tour_archive_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.destination_tour_archive_audit TO authenticated;
GRANT ALL ON public.destination_tour_archive_audit TO service_role;
DROP POLICY IF EXISTS destination_tour_archive_audit_read ON public.destination_tour_archive_audit;
CREATE POLICY destination_tour_archive_audit_read
  ON public.destination_tour_archive_audit FOR SELECT TO authenticated
  USING (public.is_linked_super_admin());

-- Keep archived Tours read-only, and prevent direct client archive toggles.
CREATE OR REPLACE FUNCTION public.destination_tour_archive_write_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $archive_guard$
DECLARE owner_role name;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.archived_at IS NOT NULL OR NEW.archived_by IS NOT NULL OR NEW.archived_reason IS NOT NULL THEN
      RAISE EXCEPTION 'New Tours cannot be created in archived state';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP='DELETE' THEN
    IF OLD.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Archived Tours must be restored before any deletion';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.archived_at IS NOT NULL AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.city_id IS DISTINCT FROM OLD.city_id
    OR NEW.tour_code IS DISTINCT FROM OLD.tour_code
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Archived Tours are read-only; restore before editing';
  END IF;

  IF OLD.archived_at IS NOT NULL
     AND NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at
     AND NEW.updated_at IS DISTINCT FROM OLD.updated_at THEN
    RAISE EXCEPTION 'Archived Tours are read-only; restore before editing';
  END IF;

  IF OLD.archived_at IS DISTINCT FROM NEW.archived_at
    OR OLD.archived_by IS DISTINCT FROM NEW.archived_by
    OR OLD.archived_reason IS DISTINCT FROM NEW.archived_reason THEN
    SELECT pg_get_userbyid(c.relowner) INTO owner_role
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='app_master_state';
    IF current_user IS DISTINCT FROM owner_role THEN
      RAISE EXCEPTION 'Tour archive changes require the authenticated archive RPC'
        USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END $archive_guard$;
DROP TRIGGER IF EXISTS destination_tour_archive_write_guard ON public.destination_tours;
CREATE TRIGGER destination_tour_archive_write_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.destination_tours
  FOR EACH ROW EXECUTE FUNCTION public.destination_tour_archive_write_guard();
REVOKE ALL ON FUNCTION public.destination_tour_archive_write_guard() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.set_destination_tours_archived(
  p_ids text[],
  p_scope_destination_id text,
  p_expected_rev text,
  p_expected_updated_at jsonb,
  p_reason text,
  p_restore boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  current_data jsonb;
  revised_data jsonb;
  current_rev text;
  revised_rev text;
  ids text[];
  matched_count integer;
  before_rows jsonb;
  after_rows jsonb;
  audit_key bigint;
  now_at timestamptz := clock_timestamp();
  actor uuid := auth.uid();
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Only an active linked Super Admin can archive or restore Tours'
      USING ERRCODE='42501';
  END IF;
  IF p_scope_destination_id IS NULL OR btrim(p_scope_destination_id)='' THEN
    RAISE EXCEPTION 'Destination scope required';
  END IF;
  SELECT coalesce(array_agg(DISTINCT btrim(item) ORDER BY btrim(item)),'{}'::text[])
    INTO ids FROM unnest(p_ids) AS u(item);
  IF cardinality(ids)<1 OR cardinality(ids)>200 OR EXISTS(SELECT 1 FROM unnest(ids) AS x(id) WHERE x.id='') THEN
    RAISE EXCEPTION 'Select between 1 and 200 valid tours';
  END IF;
  IF NOT p_restore AND (nullif(btrim(coalesce(p_reason,'')),'') IS NULL OR length(p_reason)>500) THEN
    RAISE EXCEPTION 'Provide an archive reason (1-500 characters)';
  END IF;

  SELECT data,rev INTO current_data,current_rev
  FROM public.app_master_state WHERE id='shared' FOR UPDATE;
  IF NOT FOUND OR current_rev IS DISTINCT FROM p_expected_rev THEN
    RAISE EXCEPTION 'Shared master data changed since preview; refresh and retry';
  END IF;

  PERFORM 1 FROM public.destination_tours WHERE id=ANY(ids) FOR UPDATE;
  SELECT count(*) INTO matched_count FROM public.destination_tours
    WHERE id=ANY(ids) AND city_id=p_scope_destination_id
      AND ((p_restore AND archived_at IS NOT NULL) OR (NOT p_restore AND archived_at IS NULL));
  IF matched_count<>cardinality(ids) THEN
    RAISE EXCEPTION 'Tours must belong to the selected destination and have the expected archive status';
  END IF;
  IF jsonb_typeof(p_expected_updated_at) IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_expected_updated_at))<>cardinality(ids)
     OR EXISTS (
       SELECT 1 FROM public.destination_tours t WHERE t.id=ANY(ids)
         AND ((p_expected_updated_at->>t.id) IS NULL
              OR (p_expected_updated_at->>t.id)::timestamptz IS DISTINCT FROM t.updated_at)
     ) THEN
    RAISE EXCEPTION 'Tours changed since preview; refresh and retry';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(coalesce(current_data->'destination_tours','[]'::jsonb)) t
      WHERE t->>'id'=ANY(ids) AND t->>'city_id'=p_scope_destination_id)<>cardinality(ids) THEN
    RAISE EXCEPTION 'Shared Tours and database are out of sync';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) INTO before_rows
    FROM public.destination_tours t WHERE t.id=ANY(ids);

  UPDATE public.destination_tours t SET
    archived_at = CASE WHEN p_restore THEN NULL ELSE now_at END,
    archived_by = CASE WHEN p_restore THEN NULL ELSE actor END,
    archived_reason = CASE WHEN p_restore THEN NULL ELSE btrim(p_reason) END,
    updated_at = now_at
  WHERE t.id=ANY(ids);

  -- Modify ONLY the destination_tours array; no fee/guide/hotel or quotation data changes.
  revised_data := jsonb_set(current_data,'{destination_tours}',
    (SELECT coalesce(jsonb_agg(
      CASE WHEN t->>'id'=ANY(ids) THEN
        (CASE WHEN p_restore
          THEN t - 'archived_at' - 'archived_by' - 'archived_reason'
          ELSE t || jsonb_build_object('archived_at',now_at,'archived_by',actor,'archived_reason',btrim(p_reason))
         END)
        || jsonb_build_object('updated_at',now_at)
      ELSE t END ORDER BY ord
    ),'[]'::jsonb)
    FROM jsonb_array_elements(coalesce(current_data->'destination_tours','[]'::jsonb))
      WITH ORDINALITY AS r(t,ord)),true);

  revised_rev := gen_random_uuid()::text;
  UPDATE public.app_master_state SET data=revised_data,rev=revised_rev,
    updated_at=now_at,updated_by=actor WHERE id='shared';
  SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) INTO after_rows
    FROM public.destination_tours t WHERE t.id=ANY(ids);

  INSERT INTO public.destination_tour_archive_audit
    (action,scope_destination_id,actor_id,tour_ids,reason,before_tours,after_tours,rev_before,rev_after)
  VALUES (CASE WHEN p_restore THEN 'restore' ELSE 'archive' END,p_scope_destination_id,
    actor,ids,CASE WHEN p_restore THEN NULL ELSE btrim(p_reason) END,
    before_rows,after_rows,current_rev,revised_rev)
  RETURNING audit_id INTO audit_key;

  RETURN jsonb_build_object('updated_count',cardinality(ids),'tour_ids',ids,
    'audit_id',audit_key,'rev',revised_rev,'data',revised_data);
END $$;
REVOKE ALL ON FUNCTION public.set_destination_tours_archived(text[],text,text,jsonb,text,boolean)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_destination_tours_archived(text[],text,text,jsonb,text,boolean)
  TO authenticated;
DO $$
DECLARE state_owner name;
BEGIN
  SELECT pg_get_userbyid(c.relowner) INTO state_owner
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='app_master_state';
  IF state_owner IS NULL THEN RAISE EXCEPTION 'Shared master owner not found'; END IF;
  EXECUTE format('ALTER FUNCTION public.set_destination_tours_archived(text[],text,text,jsonb,text,boolean) OWNER TO %I',state_owner);
END $$;
COMMIT;
