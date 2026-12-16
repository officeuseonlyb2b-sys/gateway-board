-- Trusted scoped bulk deletion for costing masters. The audit row contains the
-- complete pre-delete backup and is committed atomically with the deletion.
-- Prepared and tested only in the isolated PostgreSQL clone; do not deploy here.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.app_master_state') IS NULL OR to_regclass('public.crm_queries') IS NULL
    OR to_regclass('public.crm_routing_registry') IS NULL
    OR to_regclass('public.crm_standalone_quotation_reviews') IS NULL
    OR to_regclass('public.portal_brochure_snapshots') IS NULL
    OR to_regclass('public.portal_packages') IS NULL
    OR to_regclass('public.portal_package_revisions') IS NULL THEN
    RAISE EXCEPTION 'Bulk deletion requires the shared master, quotation, routing, and Portal dependency tables';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.costing_master_bulk_delete_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  collection text NOT NULL CHECK (collection IN ('destination_tours','entrance_sites','guides','activities')),
  scope_destination_id text NOT NULL,
  is_delete_all boolean NOT NULL,
  actor_id uuid NOT NULL,
  deleted_ids text[] NOT NULL,
  confirmation_text text NOT NULL,
  before_rows jsonb NOT NULL,
  dependency_check jsonb NOT NULL,
  rev_before text,
  rev_after text,
  deleted_count integer NOT NULL CHECK (deleted_count >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.costing_master_bulk_delete_audit ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.costing_master_bulk_delete_audit TO authenticated;
GRANT ALL ON public.costing_master_bulk_delete_audit TO service_role;
DROP POLICY IF EXISTS costing_master_bulk_delete_audit_super_admin_read ON public.costing_master_bulk_delete_audit;
CREATE POLICY costing_master_bulk_delete_audit_super_admin_read
  ON public.costing_master_bulk_delete_audit FOR SELECT TO authenticated
  USING (public.is_linked_super_admin());
REVOKE INSERT, UPDATE, DELETE ON public.costing_master_bulk_delete_audit FROM authenticated;

CREATE OR REPLACE FUNCTION public.costing_master_jsonb_has_target(p_document jsonb, p_target text)
RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(jsonb_path_exists(p_document, '$.** ? (@ == $target)', jsonb_build_object('target',to_jsonb(p_target))),false)
$$;
REVOKE ALL ON FUNCTION public.costing_master_jsonb_has_target(jsonb,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.costing_master_delete_dependency_report(p_targets text[])
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE report jsonb := '[]'::jsonb; found_rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('source','crm_queries','id',q.id)), '[]'::jsonb)
  INTO found_rows FROM public.crm_queries q
  WHERE EXISTS (SELECT 1 FROM unnest(p_targets) t WHERE public.costing_master_jsonb_has_target(q.data,t));
  report := report || found_rows;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source','crm_standalone_quotation_reviews','id',r.id)), '[]'::jsonb)
  INTO found_rows FROM public.crm_standalone_quotation_reviews r
  WHERE EXISTS (SELECT 1 FROM unnest(p_targets) t
    WHERE public.costing_master_jsonb_has_target(r.snapshot,t) OR public.costing_master_jsonb_has_target(r.data,t));
  report := report || found_rows;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source','crm_routing_registry','id',r.programme_id)), '[]'::jsonb)
  INTO found_rows FROM public.crm_routing_registry r
  WHERE EXISTS (SELECT 1 FROM unnest(p_targets) t WHERE public.costing_master_jsonb_has_target(r.routing,t));
  report := report || found_rows;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source','portal_brochure_snapshots','id',s.id)), '[]'::jsonb)
  INTO found_rows FROM public.portal_brochure_snapshots s
  WHERE EXISTS (SELECT 1 FROM unnest(p_targets) t WHERE public.costing_master_jsonb_has_target(s.approved_snapshot,t));
  report := report || found_rows;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source','portal_packages','id',p.id)), '[]'::jsonb)
  INTO found_rows FROM public.portal_packages p
  WHERE EXISTS (SELECT 1 FROM unnest(p_targets) t WHERE public.costing_master_jsonb_has_target(p.public_payload,t));
  report := report || found_rows;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source','portal_package_revisions','id',p.package_id||':'||p.revision)), '[]'::jsonb)
  INTO found_rows FROM public.portal_package_revisions p
  WHERE EXISTS (SELECT 1 FROM unnest(p_targets) t WHERE public.costing_master_jsonb_has_target(p.public_payload,t));
  report := report || found_rows;

  SELECT coalesce(jsonb_agg(jsonb_build_object('source','app_master_state_quotes','id',s.id)), '[]'::jsonb)
  INTO found_rows FROM public.app_master_state s
  WHERE s.id='shared' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(s.data->'quotes','[]'::jsonb)) quote_row,
      unnest(p_targets) t WHERE public.costing_master_jsonb_has_target(quote_row,t)
  );
  report := report || found_rows;
  RETURN report;
END $$;
REVOKE ALL ON FUNCTION public.costing_master_delete_dependency_report(text[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.bulk_delete_costing_master_rows(
  p_collection text,
  p_ids text[],
  p_scope_destination_id text,
  p_delete_all boolean,
  p_expected_rev text,
  p_expected_updated_at jsonb,
  p_confirmation text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  original_data jsonb;
  next_data jsonb;
  current_rev text;
  next_rev text;
  city_name text;
  collection_label text;
  ids text[] := ARRAY[]::text[];
  tour_ids text[] := ARRAY[]::text[];
  record_ids text[] := ARRAY[]::text[];
  target_ids text[] := ARRAY[]::text[];
  target_codes text[] := ARRAY[]::text[];
  linked_record_ids text[] := ARRAY[]::text[];
  expected_confirmation text;
  dependency_report jsonb;
  before_rows jsonb;
  deleted_count integer := 0;
  delete_audit_id bigint;
  item jsonb;
  expected_timestamp timestamptz;
  affected integer;
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Only an active linked Super Admin may delete costing masters' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_collection NOT IN ('destination_tours','entrance_sites','guides','activities') THEN
    RAISE EXCEPTION 'Unsupported costing master collection';
  END IF;
  IF p_scope_destination_id IS NULL OR btrim(p_scope_destination_id)='' THEN
    RAISE EXCEPTION 'A destination scope is required';
  END IF;
  IF p_delete_all AND p_ids IS NOT NULL AND cardinality(p_ids)>0 THEN
    RAISE EXCEPTION 'Delete All must not include explicit record IDs';
  END IF;
  IF NOT p_delete_all AND (cardinality(p_ids) IS NULL OR cardinality(p_ids)<1 OR cardinality(p_ids)>200) THEN
    RAISE EXCEPTION 'Select between 1 and 200 records';
  END IF;

  SELECT data,rev INTO original_data,current_rev
  FROM public.app_master_state WHERE id='shared' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shared costing master record is not initialized'; END IF;
  IF p_expected_rev IS NULL OR current_rev IS DISTINCT FROM p_expected_rev THEN
    RAISE EXCEPTION 'Shared master data changed since preview; refresh and retry';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(original_data->'destination_cities','[]'::jsonb)) city
    WHERE city->>'id'=p_scope_destination_id
  ) THEN RAISE EXCEPTION 'Selected destination no longer exists'; END IF;
  SELECT city->>'name' INTO city_name
  FROM jsonb_array_elements(coalesce(original_data->'destination_cities','[]'::jsonb)) city
  WHERE city->>'id'=p_scope_destination_id;

  collection_label := CASE p_collection
    WHEN 'destination_tours' THEN 'TOURS'
    WHEN 'entrance_sites' THEN 'ENTRANCE FEES'
    WHEN 'guides' THEN 'GUIDES'
    ELSE 'ACTIVITIES'
  END;

  IF p_collection IN ('destination_tours','entrance_sites','guides') THEN
    IF p_delete_all THEN
      SELECT coalesce(array_agg(t->>'id' ORDER BY t->>'id'),'{}'::text[]) INTO tour_ids
      FROM jsonb_array_elements(coalesce(original_data->'destination_tours','[]'::jsonb)) t
      WHERE t->>'city_id'=p_scope_destination_id;
    ELSE
      SELECT array_agg(DISTINCT btrim(value) ORDER BY btrim(value)) INTO tour_ids
      FROM unnest(p_ids) AS input(value);
      IF cardinality(tour_ids) IS NULL OR cardinality(tour_ids)<1 OR cardinality(tour_ids)>200
        OR EXISTS (SELECT 1 FROM unnest(tour_ids) value WHERE value='') THEN
        RAISE EXCEPTION 'Select between 1 and 200 valid tours';
      END IF;
      IF (SELECT count(*) FROM jsonb_array_elements(coalesce(original_data->'destination_tours','[]'::jsonb)) t
          WHERE t->>'id'=ANY(tour_ids) AND t->>'city_id'=p_scope_destination_id)<>cardinality(tour_ids) THEN
        RAISE EXCEPTION 'Selected tours must still exist in the chosen destination';
      END IF;
    END IF;

    IF (SELECT count(*) FROM public.destination_tours t WHERE t.id=ANY(tour_ids) AND t.city_id=p_scope_destination_id)<>cardinality(tour_ids) THEN
      RAISE EXCEPTION 'Destination cache and database are out of sync; refresh and retry';
    END IF;
    IF p_delete_all AND (SELECT count(*) FROM public.destination_tours t WHERE t.city_id=p_scope_destination_id)<>cardinality(tour_ids) THEN
      RAISE EXCEPTION 'Delete All blocked because destination cache and database scopes differ';
    END IF;

    IF p_collection='destination_tours' THEN
      record_ids := tour_ids;
      SELECT coalesce(array_agg(t->>'tour_code' ORDER BY t->>'tour_code'),'{}'::text[]) INTO target_codes
      FROM jsonb_array_elements(coalesce(original_data->'destination_tours','[]'::jsonb)) t WHERE t->>'id'=ANY(tour_ids);
      IF (SELECT count(*) FROM public.destination_tours t WHERE t.id=ANY(tour_ids) AND t.city_id=p_scope_destination_id)<>cardinality(tour_ids) THEN
        RAISE EXCEPTION 'One or more selected destination tours no longer exist in the database';
      END IF;
      IF (SELECT count(*) FROM jsonb_array_elements(coalesce(original_data->'destination_tours','[]'::jsonb)) t
          WHERE t->>'id'=ANY(tour_ids))<>cardinality(tour_ids) THEN
        RAISE EXCEPTION 'Destination cache and database are out of sync; refresh and retry';
      END IF;
    ELSIF p_collection='entrance_sites' THEN
      SELECT coalesce(array_agg(DISTINCT site->>'id' ORDER BY site->>'id'),'{}'::text[]) INTO record_ids
      FROM jsonb_array_elements(coalesce(original_data->'entrance_sites','[]'::jsonb)) site
      WHERE site->>'tour_id'=ANY(tour_ids);
    ELSE
      SELECT coalesce(array_agg(DISTINCT guide->>'id' ORDER BY guide->>'id'),'{}'::text[]) INTO record_ids
      FROM jsonb_array_elements(coalesce(original_data->'guides','[]'::jsonb)) guide
      WHERE guide->>'tour_id'=ANY(tour_ids);
    END IF;
  ELSE
    IF p_delete_all THEN
      SELECT coalesce(array_agg(activity->>'id' ORDER BY activity->>'id'),'{}'::text[]) INTO record_ids
      FROM jsonb_array_elements(coalesce(original_data->'activities','[]'::jsonb)) activity
      WHERE activity->>'destination_id'=p_scope_destination_id;
    ELSE
      SELECT array_agg(DISTINCT btrim(value) ORDER BY btrim(value)) INTO record_ids
      FROM unnest(p_ids) AS input(value);
      IF cardinality(record_ids) IS NULL OR cardinality(record_ids)<1 OR cardinality(record_ids)>200
        OR EXISTS (SELECT 1 FROM unnest(record_ids) value WHERE value='') THEN
        RAISE EXCEPTION 'Select between 1 and 200 valid activities';
      END IF;
      IF (SELECT count(*) FROM jsonb_array_elements(coalesce(original_data->'activities','[]'::jsonb)) activity
          WHERE activity->>'id'=ANY(record_ids) AND activity->>'destination_id'=p_scope_destination_id)<>cardinality(record_ids) THEN
        RAISE EXCEPTION 'Selected activities must still exist in the chosen destination';
      END IF;
    END IF;
  END IF;

  IF cardinality(record_ids) IS NULL OR cardinality(record_ids)<1 THEN
    RAISE EXCEPTION 'No records exist in the selected module and destination scope';
  END IF;
  IF p_delete_all AND cardinality(record_ids)>500 THEN RAISE EXCEPTION 'Delete All scope exceeds the 500-record safety limit'; END IF;

  IF p_delete_all THEN
    expected_confirmation := format('DELETE ALL %s — %s',collection_label,city_name);
  ELSE
    expected_confirmation := format('DELETE %s (%s)',collection_label,cardinality(record_ids));
  END IF;
  IF p_confirmation IS DISTINCT FROM expected_confirmation THEN
    RAISE EXCEPTION 'Typed confirmation did not match the requested module and scope';
  END IF;

  IF p_collection='destination_tours' THEN
    SELECT coalesce(array_agg(DISTINCT linked_id ORDER BY linked_id),'{}'::text[]) INTO linked_record_ids
    FROM (
      SELECT site->>'id' AS linked_id FROM jsonb_array_elements(coalesce(original_data->'entrance_sites','[]'::jsonb)) site WHERE site->>'tour_id'=ANY(tour_ids)
      UNION ALL
      SELECT guide->>'id' AS linked_id FROM jsonb_array_elements(coalesce(original_data->'guides','[]'::jsonb)) guide WHERE guide->>'tour_id'=ANY(tour_ids)
    ) linked WHERE linked_id IS NOT NULL;
    target_ids := record_ids || coalesce(target_codes,'{}'::text[]) || linked_record_ids;
    IF to_regclass('public.destination_tour_code_aliases') IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.destination_tour_code_aliases a WHERE a.tour_id=ANY(tour_ids)
    ) THEN RAISE EXCEPTION 'Deletion blocked: selected tours have reserved historical Tour Codes'; END IF;
    IF to_regclass('public.destination_tour_code_audit') IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.destination_tour_code_audit a WHERE a.tour_id=ANY(tour_ids)
    ) THEN RAISE EXCEPTION 'Deletion blocked: selected tours have Tour Code audit history'; END IF;
  ELSIF p_collection IN ('entrance_sites','guides') THEN
    target_ids := record_ids;
  ELSE
    target_ids := record_ids;
  END IF;
  dependency_report := public.costing_master_delete_dependency_report(target_ids);
  IF jsonb_array_length(dependency_report)>0 THEN
    RAISE EXCEPTION 'Deletion blocked by % persistent quotation, routing, or Portal dependency record(s)',jsonb_array_length(dependency_report);
  END IF;

  IF p_collection='destination_tours' THEN
    PERFORM 1 FROM public.destination_tours t WHERE t.id=ANY(tour_ids) FOR UPDATE;
    IF jsonb_typeof(p_expected_updated_at) IS DISTINCT FROM 'object'
      OR (SELECT count(*) FROM jsonb_object_keys(p_expected_updated_at))<>cardinality(tour_ids) THEN
      RAISE EXCEPTION 'Current database timestamps are required for every selected tour';
    END IF;
    FOR item IN SELECT jsonb_build_object('id',t.id,'updated_at',t.updated_at) FROM public.destination_tours t WHERE t.id=ANY(tour_ids) LOOP
      expected_timestamp := (p_expected_updated_at->>(item->>'id'))::timestamptz;
      IF expected_timestamp IS NULL OR expected_timestamp IS DISTINCT FROM (item->>'updated_at')::timestamptz THEN
        RAISE EXCEPTION 'One or more tours changed since preview; refresh and retry';
      END IF;
    END LOOP;
    SELECT jsonb_build_object(
      'destination_tours',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) FROM public.destination_tours t WHERE t.id=ANY(tour_ids)),
      'master_destination_tours',(SELECT coalesce(jsonb_agg(t),'[]'::jsonb) FROM jsonb_array_elements(original_data->'destination_tours') t WHERE t->>'id'=ANY(tour_ids)),
      'entrance_sites',(SELECT coalesce(jsonb_agg(s),'[]'::jsonb) FROM jsonb_array_elements(coalesce(original_data->'entrance_sites','[]'::jsonb)) s WHERE s->>'tour_id'=ANY(tour_ids)),
      'guides',(SELECT coalesce(jsonb_agg(g),'[]'::jsonb) FROM jsonb_array_elements(coalesce(original_data->'guides','[]'::jsonb)) g WHERE g->>'tour_id'=ANY(tour_ids))
    ) INTO before_rows;
  ELSIF p_collection='entrance_sites' THEN
    SELECT coalesce(jsonb_agg(s),'[]'::jsonb) INTO before_rows FROM jsonb_array_elements(original_data->'entrance_sites') s WHERE s->>'id'=ANY(record_ids);
  ELSIF p_collection='guides' THEN
    SELECT coalesce(jsonb_agg(g),'[]'::jsonb) INTO before_rows FROM jsonb_array_elements(original_data->'guides') g WHERE g->>'id'=ANY(record_ids);
  ELSE
    SELECT coalesce(jsonb_agg(a),'[]'::jsonb) INTO before_rows FROM jsonb_array_elements(original_data->'activities') a WHERE a->>'id'=ANY(record_ids);
  END IF;

  INSERT INTO public.costing_master_bulk_delete_audit(collection,scope_destination_id,is_delete_all,actor_id,deleted_ids,confirmation_text,before_rows,dependency_check,rev_before,deleted_count)
  VALUES (p_collection,p_scope_destination_id,p_delete_all,auth.uid(),record_ids,p_confirmation,before_rows,
    jsonb_build_object('checked_tables',jsonb_build_array('crm_queries','crm_standalone_quotation_reviews','crm_routing_registry','portal_brochure_snapshots','portal_packages','portal_package_revisions','app_master_state.quotes'),'dependencies_found',0),current_rev,cardinality(record_ids))
  RETURNING costing_master_bulk_delete_audit.audit_id INTO delete_audit_id;

  IF p_collection='destination_tours' THEN
    next_data := jsonb_set(original_data,'{destination_tours}',(
      SELECT coalesce(jsonb_agg(t ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(original_data->'destination_tours') WITH ORDINALITY AS rows(t,ord) WHERE t->>'id'<>ALL(tour_ids)
    ),true);
    next_data := jsonb_set(next_data,'{entrance_sites}',(
      SELECT coalesce(jsonb_agg(s ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(coalesce(next_data->'entrance_sites','[]'::jsonb)) WITH ORDINALITY AS rows(s,ord) WHERE s->>'tour_id'<>ALL(tour_ids)
    ),true);
    next_data := jsonb_set(next_data,'{guides}',(
      SELECT coalesce(jsonb_agg(g ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(coalesce(next_data->'guides','[]'::jsonb)) WITH ORDINALITY AS rows(g,ord) WHERE g->>'tour_id'<>ALL(tour_ids)
    ),true);
    DELETE FROM public.destination_tours WHERE id=ANY(tour_ids);
    GET DIAGNOSTICS affected=ROW_COUNT;
    IF affected<>cardinality(tour_ids) THEN RAISE EXCEPTION 'Destination tour delete count did not match the pre-delete backup'; END IF;
    deleted_count := affected;
  ELSIF p_collection='entrance_sites' THEN
    next_data := jsonb_set(original_data,'{entrance_sites}',(
      SELECT coalesce(jsonb_agg(s ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(original_data->'entrance_sites') WITH ORDINALITY AS rows(s,ord) WHERE s->>'id'<>ALL(record_ids)
    ),true);
    deleted_count := cardinality(record_ids);
  ELSIF p_collection='guides' THEN
    next_data := jsonb_set(original_data,'{guides}',(
      SELECT coalesce(jsonb_agg(g ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(original_data->'guides') WITH ORDINALITY AS rows(g,ord) WHERE g->>'id'<>ALL(record_ids)
    ),true);
    deleted_count := cardinality(record_ids);
  ELSE
    next_data := jsonb_set(original_data,'{activities}',(
      SELECT coalesce(jsonb_agg(a ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(original_data->'activities') WITH ORDINALITY AS rows(a,ord) WHERE a->>'id'<>ALL(record_ids)
    ),true);
    deleted_count := cardinality(record_ids);
  END IF;

  next_rev := gen_random_uuid()::text;
  UPDATE public.app_master_state SET data=next_data,rev=next_rev,updated_by=auth.uid(),updated_at=clock_timestamp() WHERE id='shared';
  UPDATE public.costing_master_bulk_delete_audit SET rev_after=next_rev WHERE costing_master_bulk_delete_audit.audit_id=delete_audit_id;

  RETURN jsonb_build_object('collection',p_collection,'scope_destination_id',p_scope_destination_id,
    'deleted_count',deleted_count,'deleted_ids',record_ids,'audit_id',delete_audit_id,'rev',next_rev,'data',next_data,
    'dependency_check',dependency_report);
END $$;
REVOKE ALL ON FUNCTION public.bulk_delete_costing_master_rows(text,text[],text,boolean,text,jsonb,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.bulk_delete_costing_master_rows(text,text[],text,boolean,text,jsonb,text) TO authenticated;
DO $$
DECLARE state_owner name;
BEGIN
  SELECT owner_role.rolname INTO state_owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles owner_role ON owner_role.oid=c.relowner
  WHERE n.nspname='public' AND c.relname='app_master_state';
  IF state_owner IS NULL THEN RAISE EXCEPTION 'Cannot determine app_master_state owner for secure delete RPC'; END IF;
  EXECUTE format('ALTER FUNCTION public.costing_master_jsonb_has_target(jsonb,text) OWNER TO %I',state_owner);
  EXECUTE format('ALTER FUNCTION public.costing_master_delete_dependency_report(text[]) OWNER TO %I',state_owner);
  EXECUTE format('ALTER FUNCTION public.bulk_delete_costing_master_rows(text,text[],text,boolean,text,jsonb,text) OWNER TO %I',state_owner);
END $$;

COMMIT;
