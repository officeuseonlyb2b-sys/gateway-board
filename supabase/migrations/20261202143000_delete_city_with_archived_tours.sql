-- Narrow, audited City Delete for cities whose Tours are already all archived.
-- Uses existing archive/restore, bulk delete and city cleanup RPCs in ONE transaction.
-- Super Admin required; quotation/Portal/routing/code-history dependencies block deletion.
-- This file does not execute any deletion by itself; it only defines a callable RPC.

DO $preflight$
BEGIN
  IF to_regprocedure('public.set_destination_tours_archived(text[],text,text,jsonb,text,boolean)') IS NULL
     OR to_regprocedure('public.bulk_delete_costing_master_rows(text,text[],text,boolean,text,jsonb,text)') IS NULL
     OR to_regprocedure('public.cleanup_destination_cities(text[],text,text)') IS NULL
     OR to_regprocedure('public.is_linked_super_admin()') IS NULL
     OR to_regclass('public.destination_tour_archive_audit') IS NULL
     OR to_regclass('public.costing_master_bulk_delete_audit') IS NULL
     OR to_regclass('public.destination_city_cleanup_audit') IS NULL THEN
    RAISE EXCEPTION 'Existing audited Delete/Archive RPCs and backup tables are required';
  END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION public.delete_destination_city_with_archived_tours(
  p_city_id text,
  p_expected_rev text,
  p_confirmation text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,public AS $delete_city$
DECLARE
  v_city_name text;
  v_master jsonb;
  v_rev text;
  v_ids text[];
  v_count integer;
  v_active_count integer;
  v_expected text;
  v_ts jsonb;
  v_restore jsonb;
  v_bulk jsonb;
  v_city jsonb;
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Only an active linked Super Admin can permanently delete a destination'
      USING ERRCODE='42501';
  END IF;
  IF nullif(btrim(coalesce(p_city_id,'')),'') IS NULL THEN
    RAISE EXCEPTION 'Destination ID is required';
  END IF;
  SELECT d.name INTO v_city_name FROM public.destination_cities d WHERE d.id=p_city_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Destination no longer exists; refresh first';
  END IF;
  SELECT s.data,s.rev INTO v_master,v_rev
    FROM public.app_master_state s WHERE s.id='shared' FOR UPDATE;
  IF NOT FOUND OR v_rev IS DISTINCT FROM p_expected_rev THEN
    RAISE EXCEPTION 'Shared master revision changed; refresh before deleting';
  END IF;

  SELECT coalesce(array_agg(t.id ORDER BY t.id),'{}'::text[]),
         count(*)::integer,
         count(*) FILTER (WHERE t.archived_at IS NULL)::integer
    INTO v_ids,v_count,v_active_count
    FROM public.destination_tours t WHERE t.city_id=p_city_id;
  IF v_count>200 THEN
    RAISE EXCEPTION 'City contains more than 200 archived Tours; use smaller reviewed batches';
  END IF;
  IF v_active_count>0 THEN
    RAISE EXCEPTION 'City still contains % active Tour(s). Remove them from active lists first',v_active_count;
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(coalesce(v_master->'destination_tours','[]'::jsonb)) t
      WHERE t->>'city_id'=p_city_id)<>v_count THEN
    RAISE EXCEPTION 'Relational and shared Tour records differ; refresh before deleting';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_master->'destination_cities','[]'::jsonb)) c
      WHERE c->>'id'=p_city_id AND c->>'name'=v_city_name) THEN
    RAISE EXCEPTION 'Destination master mismatch; refresh before deleting';
  END IF;
  v_expected := format('DELETE CITY %s AND %s ARCHIVED TOURS',v_city_name,v_count);
  IF p_confirmation IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'Typed confirmation mismatch; no record deleted';
  END IF;

  IF v_count>0 THEN
    -- The Restore RPC preserves its own before/after audit. Bulk Delete then
    -- performs strong dependency checks and stores a full pre-delete backup.
    SELECT coalesce(jsonb_object_agg(t.id,t.updated_at::text),'{}'::jsonb)
      INTO v_ts FROM public.destination_tours t WHERE t.id=ANY(v_ids);
    v_restore := public.set_destination_tours_archived(
      v_ids,p_city_id,v_rev,v_ts,'',true
    );
    IF (v_restore->>'updated_count')::integer<>v_count THEN
      RAISE EXCEPTION 'Tour restore count mismatch; transaction will roll back';
    END IF;
    SELECT coalesce(jsonb_object_agg(t.id,t.updated_at::text),'{}'::jsonb)
      INTO v_ts FROM public.destination_tours t WHERE t.id=ANY(v_ids);
    v_bulk := public.bulk_delete_costing_master_rows(
      'destination_tours',v_ids,p_city_id,false,
      v_restore->>'rev',v_ts,format('DELETE TOURS (%s)',v_count)
    );
    IF (v_bulk->>'deleted_count')::integer<>v_count THEN
      RAISE EXCEPTION 'Tour Delete count mismatch; transaction will roll back';
    END IF;
    v_rev := v_bulk->>'rev';
  END IF;

  -- Existing city cleanup refuses remaining costing, quotations, routing or
  -- Portal links. Its audit is committed together with the two above audits.
  v_city := public.cleanup_destination_cities(
    ARRAY[p_city_id],v_rev,'CLEAN UP DESTINATION CITIES (1)'
  );
  IF (v_city->>'deleted_count')::integer<>1 THEN
    RAISE EXCEPTION 'City cleanup count mismatch; transaction will roll back';
  END IF;
  RETURN jsonb_build_object(
    'deleted_city_id',p_city_id,
    'deleted_tours',v_count,
    'archive_audit_id',CASE WHEN v_restore IS NULL THEN NULL ELSE (v_restore->>'audit_id')::bigint END,
    'delete_audit_id',CASE WHEN v_bulk IS NULL THEN NULL ELSE (v_bulk->>'audit_id')::bigint END,
    'city_audit_id',(v_city->>'audit_id')::bigint,
    'rev',v_city->>'rev',
    'data',v_city->'data'
  );
END $delete_city$;

REVOKE ALL ON FUNCTION public.delete_destination_city_with_archived_tours(text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.delete_destination_city_with_archived_tours(text,text,text) TO authenticated;
DO $owner$
DECLARE state_owner name;
BEGIN
  SELECT pg_get_userbyid(c.relowner) INTO state_owner
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='app_master_state';
  IF state_owner IS NULL THEN RAISE EXCEPTION 'Shared master owner could not be verified'; END IF;
  EXECUTE format('ALTER FUNCTION public.delete_destination_city_with_archived_tours(text,text,text) OWNER TO %I',state_owner);
END $owner$;
