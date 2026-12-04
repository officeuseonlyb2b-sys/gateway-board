-- Controlled cleanup of empty destination-city master entries. This deliberately
-- does not delete tours, entrance fees, guides, activities, Hotels, or any CRM
-- history: those must have been removed through their own audited RPCs first.
BEGIN;

CREATE TABLE public.destination_city_cleanup_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL,
  city_ids text[] NOT NULL,
  confirmation_text text NOT NULL,
  rev_before text NOT NULL,
  rev_after text NOT NULL,
  before_rows jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.destination_city_cleanup_audit ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.destination_city_cleanup_audit TO authenticated;
GRANT ALL ON public.destination_city_cleanup_audit TO service_role;
REVOKE INSERT, UPDATE, DELETE ON public.destination_city_cleanup_audit FROM authenticated;
CREATE POLICY destination_city_cleanup_audit_read ON public.destination_city_cleanup_audit
  FOR SELECT TO authenticated USING (public.is_linked_super_admin());

CREATE OR REPLACE FUNCTION public.cleanup_destination_cities(
  p_city_ids text[], p_expected_rev text, p_confirmation text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  ids text[]; master jsonb; next_master jsonb; current_rev text; next_rev text;
  expected_confirmation text; before_rows jsonb; v_audit_id bigint; deleted_count integer;
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Only an active linked Super Admin may clean up destination cities' USING ERRCODE='insufficient_privilege';
  END IF;
  IF cardinality(p_city_ids) IS NULL OR cardinality(p_city_ids)<1 OR cardinality(p_city_ids)>200 THEN
    RAISE EXCEPTION 'Select between 1 and 200 destination cities';
  END IF;
  SELECT array_agg(DISTINCT btrim(value) ORDER BY btrim(value)) INTO ids FROM unnest(p_city_ids) value;
  IF EXISTS (SELECT 1 FROM unnest(ids) id WHERE id='') THEN RAISE EXCEPTION 'Destination city IDs must not be blank'; END IF;

  SELECT data,rev INTO master,current_rev FROM public.app_master_state WHERE id='shared' FOR UPDATE;
  IF NOT FOUND OR p_expected_rev IS DISTINCT FROM current_rev THEN
    RAISE EXCEPTION 'Shared master data changed since preview; refresh and retry';
  END IF;
  IF (SELECT count(*) FROM public.destination_cities WHERE id=ANY(ids))<>cardinality(ids)
    OR (SELECT count(*) FROM jsonb_array_elements(coalesce(master->'destination_cities','[]'::jsonb)) c WHERE c->>'id'=ANY(ids))<>cardinality(ids) THEN
    RAISE EXCEPTION 'Selected destination cities no longer match both master stores';
  END IF;
  expected_confirmation := format('CLEAN UP DESTINATION CITIES (%s)', cardinality(ids));
  IF p_confirmation IS DISTINCT FROM expected_confirmation THEN RAISE EXCEPTION 'Typed confirmation did not match the city cleanup scope'; END IF;

  -- Refuse cleanup if any operational master data remains in either store.
  IF EXISTS (SELECT 1 FROM public.destination_tours WHERE city_id=ANY(ids))
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(master->'destination_tours','[]'::jsonb)) x WHERE x->>'city_id'=ANY(ids))
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(master->'entrance_sites','[]'::jsonb)) x WHERE x->>'city_id'=ANY(ids))
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(master->'guides','[]'::jsonb)) x WHERE x->>'city_id'=ANY(ids))
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(master->'activities','[]'::jsonb)) x WHERE x->>'destination_id'=ANY(ids)) THEN
    RAISE EXCEPTION 'City cleanup blocked: tours or costing records remain in the selected scope';
  END IF;
  -- Hotels use the separate legacy cities catalogue; nevertheless reject any
  -- direct city-id reference instead of risking a silent cross-master break.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(master->'hotels','[]'::jsonb)) h WHERE h->>'city_id'=ANY(ids)) THEN
    RAISE EXCEPTION 'City cleanup blocked: a Hotel references the selected destination city';
  END IF;
  IF jsonb_array_length(public.costing_master_delete_dependency_report(ids)) > 0 THEN
    RAISE EXCEPTION 'City cleanup blocked by quotation, routing, Portal, or historical dependency records';
  END IF;

  SELECT jsonb_build_object(
    'destination_cities',(SELECT coalesce(jsonb_agg(to_jsonb(c)),'[]'::jsonb) FROM public.destination_cities c WHERE c.id=ANY(ids)),
    'master_destination_cities',(SELECT coalesce(jsonb_agg(c),'[]'::jsonb) FROM jsonb_array_elements(coalesce(master->'destination_cities','[]'::jsonb)) c WHERE c->>'id'=ANY(ids))
  ) INTO before_rows;

  next_master := jsonb_set(master,'{destination_cities}',(
    SELECT coalesce(jsonb_agg(c ORDER BY ord),'[]'::jsonb)
    FROM jsonb_array_elements(coalesce(master->'destination_cities','[]'::jsonb)) WITH ORDINALITY rows(c,ord)
    WHERE c->>'id'<>ALL(ids)
  ),true);
  next_rev := pg_catalog.gen_random_uuid()::text;
  INSERT INTO public.destination_city_cleanup_audit(actor_id,city_ids,confirmation_text,rev_before,rev_after,before_rows)
    VALUES(auth.uid(),ids,p_confirmation,current_rev,next_rev,before_rows) RETURNING audit_id INTO v_audit_id;
  DELETE FROM public.destination_cities WHERE id=ANY(ids);
  GET DIAGNOSTICS deleted_count=ROW_COUNT;
  IF deleted_count<>cardinality(ids) THEN RAISE EXCEPTION 'Destination-city deletion count did not match audited scope'; END IF;
  UPDATE public.app_master_state SET data=next_master,rev=next_rev,updated_by=auth.uid(),updated_at=clock_timestamp() WHERE id='shared';
  RETURN jsonb_build_object('deleted_count',deleted_count,'deleted_ids',ids,'audit_id',v_audit_id,'rev',next_rev,'data',next_master);
END $$;
REVOKE ALL ON FUNCTION public.cleanup_destination_cities(text[],text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cleanup_destination_cities(text[],text,text) TO authenticated;
DO $$ DECLARE state_owner name; BEGIN
  SELECT r.rolname INTO state_owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='public' AND c.relname='app_master_state';
  IF state_owner IS NULL THEN RAISE EXCEPTION 'Cannot determine secure RPC owner'; END IF;
  EXECUTE format('ALTER TABLE public.destination_city_cleanup_audit OWNER TO %I',state_owner);
  EXECUTE format('ALTER FUNCTION public.cleanup_destination_cities(text[],text,text) OWNER TO %I',state_owner);
END $$;
COMMIT;
