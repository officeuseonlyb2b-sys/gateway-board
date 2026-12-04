-- v4: City removal in the Destinations screen is a status-only retirement.
-- Existing quotations, Tour Codes, Guides, Entrance Fees, routing and Portal
-- references are NEVER altered or removed. This is NOT physical deletion.
-- No relational destination_cities UPDATE: old browser tabs must not think a
-- linked City disappeared and accidentally write a truncated master cache.
-- A distinct RPC keeps legacy v3 clients guarded.
-- In particular, do not weaken the historical dependency guards on the
-- separate permanent-delete RPCs.
DO $preflight$
BEGIN
 IF to_regclass('public.destination_cities') IS NULL
    OR to_regclass('public.destination_tours') IS NULL
    OR to_regclass('public.app_master_state') IS NULL
    OR to_regclass('public.destination_city_retirement_audit') IS NULL
    OR to_regprocedure('public.is_linked_super_admin()') IS NULL THEN
   RAISE EXCEPTION 'Required linked CRM city-retirement schema not installed';
 END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_attribute
   WHERE attrelid='public.destination_cities'::regclass
     AND attname='retired_at' AND NOT attisdropped
 ) THEN
   RAISE EXCEPTION 'City retired_at schema missing; install v3 first';
 END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION public.retire_destination_city_status_only_v4(
 p_city_id text,
 p_expected_rev text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $retire_city$
DECLARE
 v_city public.destination_cities%ROWTYPE;
 v_master jsonb;
 v_next jsonb;
 v_prev_rev text;
 v_new_rev text;
 v_tour_ids text[] := ARRAY[]::text[];
 v_active integer := 0;
 v_audit bigint;
 v_time timestamptz := clock_timestamp();
 v_actor uuid := auth.uid();
BEGIN
 IF v_actor IS NULL OR NOT public.is_linked_super_admin() THEN
  RAISE EXCEPTION 'Only an active linked Super Admin can retire a destination' USING ERRCODE='42501';
 END IF;
 IF nullif(btrim(coalesce(p_city_id,'')),'') IS NULL THEN
  RAISE EXCEPTION 'Destination ID is required';
 END IF;
 SELECT * INTO v_city FROM public.destination_cities WHERE id=p_city_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Destination not found; refresh and retry'; END IF;
 IF v_city.retired_at IS NOT NULL THEN RAISE EXCEPTION 'Destination already removed from active list'; END IF;
 SELECT data,rev INTO v_master,v_prev_rev
   FROM public.app_master_state WHERE id='shared' FOR UPDATE;
 IF NOT FOUND OR v_prev_rev IS DISTINCT FROM p_expected_rev THEN
  RAISE EXCEPTION 'Master changed since preview; refresh and retry';
 END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(coalesce(v_master->'destination_cities','[]'::jsonb)) c
     WHERE c->>'id'=p_city_id AND c->>'name'=v_city.name
       AND nullif(c->>'retired_at','') IS NULL) <> 1 THEN
  RAISE EXCEPTION 'City missing from active master or already hidden; refresh and retry';
 END IF;
 SELECT coalesce(array_agg(t.id ORDER BY t.id),ARRAY[]::text[]),
        count(*) FILTER(WHERE t.archived_at IS NULL)::integer
 INTO v_tour_ids,v_active
 FROM public.destination_tours t WHERE t.city_id=p_city_id;
 IF cardinality(v_tour_ids)>200 THEN RAISE EXCEPTION 'More than 200 Tours; manual review required'; END IF;
 IF v_active>0 THEN RAISE EXCEPTION 'Remove % active Tour(s) first',v_active; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(coalesce(v_master->'destination_tours','[]'::jsonb)) t
     WHERE t->>'city_id'=p_city_id) <> cardinality(v_tour_ids) THEN
  RAISE EXCEPTION 'Tour cache and relational records differ; refresh and retry';
 END IF;

 -- Keep all city and Tour objects, all linked records and every historic code.
 -- Change only ONE city object's UI visibility marker in the master. The
 -- relational City row remains ACTIVE for old frontend compatibility. The
 -- reference graph stays valid even with thousands of quotation/Portal links.
 v_next := jsonb_set(v_master,'{destination_cities}',(
  SELECT coalesce(jsonb_agg(
   CASE WHEN c->>'id'=p_city_id
    THEN c || jsonb_build_object('retired_at',v_time,'retired_by',v_actor)
    ELSE c END ORDER BY ord
   ),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_master->'destination_cities','[]'::jsonb))
    WITH ORDINALITY AS rows(c,ord)
 ),true);
 v_new_rev := gen_random_uuid()::text;
 INSERT INTO public.destination_city_retirement_audit
   (actor_id,city_id,city_name,preserved_tour_ids,rev_before,rev_after,before_city,before_master,after_master)
 VALUES (v_actor,p_city_id,v_city.name,v_tour_ids,v_prev_rev,v_new_rev,to_jsonb(v_city),v_master,v_next)
 RETURNING audit_id INTO v_audit;
 UPDATE public.app_master_state
  SET data=v_next,rev=v_new_rev,updated_by=v_actor,updated_at=v_time WHERE id='shared';
 RETURN jsonb_build_object(
  'retired_city_id',p_city_id,
  'preserved_tours',cardinality(v_tour_ids),
  'audit_id',v_audit,'rev',v_new_rev,'data',v_next
 );
END $retire_city$;

REVOKE ALL ON FUNCTION public.retire_destination_city_status_only_v4(text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.retire_destination_city_status_only_v4(text,text) TO authenticated;
DO $owner$
DECLARE state_owner name;
BEGIN
 SELECT pg_get_userbyid(c.relowner) INTO state_owner
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname='app_master_state';
 IF state_owner IS NULL THEN RAISE EXCEPTION 'Cannot establish audited RPC owner'; END IF;
 EXECUTE format('ALTER FUNCTION public.retire_destination_city_status_only_v4(text,text) OWNER TO %I',state_owner);
END $owner$;
