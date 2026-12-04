-- Explicitly remove a destination from active CRM catalogues while preserving
-- its relational Tour rows, immutable/reserved codes, code aliases, and audits.
-- This is a logical retirement, NOT physical erasure. No source records are
-- removed by installing this function. Existing quotations / portal links block.
DO $preflight$
BEGIN
 IF to_regclass('public.destination_cities') IS NULL OR to_regclass('public.destination_tours') IS NULL
  OR to_regclass('public.app_master_state') IS NULL
  OR to_regprocedure('public.is_linked_super_admin()') IS NULL
  OR to_regprocedure('public.costing_master_delete_dependency_report(text[])') IS NULL THEN
  RAISE EXCEPTION 'Required destination/history/dependency schema is missing';
 END IF;
END $preflight$;

ALTER TABLE public.destination_cities
 ADD COLUMN IF NOT EXISTS retired_at timestamptz,
 ADD COLUMN IF NOT EXISTS retired_by uuid;
CREATE INDEX IF NOT EXISTS destination_cities_retired_at_idx
 ON public.destination_cities(retired_at);

CREATE TABLE IF NOT EXISTS public.destination_city_retirement_audit (
 audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id uuid NOT NULL,
 city_id text NOT NULL,
 city_name text NOT NULL,
 preserved_tour_ids text[] NOT NULL,
 rev_before text NOT NULL,
 rev_after text NOT NULL,
 before_city jsonb NOT NULL,
 before_master jsonb NOT NULL,
 after_master jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.destination_city_retirement_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.destination_city_retirement_audit FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.destination_city_retirement_audit TO authenticated;
GRANT ALL ON public.destination_city_retirement_audit TO service_role;
DROP POLICY IF EXISTS destination_city_retirement_audit_superadmin ON public.destination_city_retirement_audit;
CREATE POLICY destination_city_retirement_audit_superadmin
 ON public.destination_city_retirement_audit FOR SELECT TO authenticated
 USING (public.is_linked_super_admin());

CREATE OR REPLACE FUNCTION public.retire_destination_city_preserving_history(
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
 v_codes text[] := ARRAY[]::text[];
 v_linked_ids text[] := ARRAY[]::text[];
 v_targets text[] := ARRAY[]::text[];
 v_active integer := 0;
 v_audit bigint;
 v_time timestamptz := clock_timestamp();
 v_actor uuid := auth.uid();
 v_dependencies jsonb;
BEGIN
 IF NOT public.is_linked_super_admin() OR v_actor IS NULL THEN
  RAISE EXCEPTION 'Only an active linked Super Admin can remove a destination' USING ERRCODE='42501';
 END IF;
 IF nullif(btrim(coalesce(p_city_id,'')),'') IS NULL THEN
  RAISE EXCEPTION 'Destination ID is required';
 END IF;
 SELECT * INTO v_city FROM public.destination_cities WHERE id=p_city_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Destination not found; refresh and retry'; END IF;
 IF v_city.retired_at IS NOT NULL THEN RAISE EXCEPTION 'Destination already removed from active catalogue'; END IF;
 SELECT data,rev INTO v_master,v_prev_rev
 FROM public.app_master_state WHERE id='shared' FOR UPDATE;
 IF NOT FOUND OR v_prev_rev IS DISTINCT FROM p_expected_rev THEN
  RAISE EXCEPTION 'Master changed since preview; refresh and retry';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(v_master->'destination_cities','[]'::jsonb)) x
              WHERE x->>'id'=p_city_id AND x->>'name'=v_city.name) THEN
  RAISE EXCEPTION 'City master and database are inconsistent';
 END IF;
 SELECT coalesce(array_agg(t.id ORDER BY t.id),ARRAY[]::text[]),
        coalesce(array_agg(t.tour_code ORDER BY t.id),ARRAY[]::text[]),
        count(*) FILTER(WHERE t.archived_at IS NULL)::integer
 INTO v_tour_ids,v_codes,v_active
 FROM public.destination_tours t WHERE t.city_id=p_city_id;
 IF cardinality(v_tour_ids)>200 THEN RAISE EXCEPTION 'More than 200 Tours; manual review required'; END IF;
 IF v_active>0 THEN RAISE EXCEPTION 'Remove % active Tour(s) first',v_active; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(coalesce(v_master->'destination_tours','[]'::jsonb)) x
     WHERE x->>'city_id'=p_city_id) <> cardinality(v_tour_ids) THEN
  RAISE EXCEPTION 'Tour cache and relational records differ; refresh and retry';
 END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_master->'hotels','[]'::jsonb)) h
            WHERE h->>'city_id'=p_city_id) THEN
  RAISE EXCEPTION 'Destination linked to a Hotel; cannot remove';
 END IF;

 -- Guard against all live historical consumers before retiring operational
 -- master references. Tour-code ALIAS/AUDIT rows are NOT considered blockers:
 -- they are left entirely untouched, including their foreign keys to Tours.
 SELECT coalesce(array_agg(DISTINCT val),ARRAY[]::text[]) INTO v_linked_ids FROM (
  SELECT s->>'id' val FROM jsonb_array_elements(coalesce(v_master->'entrance_sites','[]'::jsonb)) s
   WHERE s->>'city_id'=p_city_id OR s->>'tour_id'=ANY(v_tour_ids)
  UNION ALL SELECT g->>'id' FROM jsonb_array_elements(coalesce(v_master->'guides','[]'::jsonb)) g
   WHERE g->>'tour_id'=ANY(v_tour_ids) OR g->>'city'=v_city.name OR g->>'destination'=v_city.name
  UNION ALL SELECT a->>'id' FROM jsonb_array_elements(coalesce(v_master->'activities','[]'::jsonb)) a
   WHERE a->>'destination_id'=p_city_id
 ) referenced WHERE val IS NOT NULL;
 v_targets := ARRAY[p_city_id,v_city.name] || v_tour_ids || v_codes || v_linked_ids;
 v_dependencies := public.costing_master_delete_dependency_report(v_targets);
 IF jsonb_array_length(v_dependencies)>0 THEN
  RAISE EXCEPTION 'Destination removal blocked by % quotation/routing/Portal reference(s); histories preserved',
    jsonb_array_length(v_dependencies);
 END IF;

 -- Remove operational catalogue entries only. Relational Tours, aliases,
 -- audit records and historical business-key reservations are preserved.
 v_next := v_master;
 v_next := jsonb_set(v_next,'{destination_cities}',(
  SELECT coalesce(jsonb_agg(x ORDER BY pos),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_next->'destination_cities','[]'::jsonb)) WITH ORDINALITY AS e(x,pos)
  WHERE x->>'id'<>p_city_id
 ),true);
 v_next := jsonb_set(v_next,'{destination_tours}',(
  SELECT coalesce(jsonb_agg(x ORDER BY pos),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_next->'destination_tours','[]'::jsonb)) WITH ORDINALITY AS e(x,pos)
  WHERE x->>'city_id'<>p_city_id
 ),true);
 v_next := jsonb_set(v_next,'{entrance_cities}',(
  SELECT coalesce(jsonb_agg(x ORDER BY pos),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_next->'entrance_cities','[]'::jsonb)) WITH ORDINALITY AS e(x,pos)
  WHERE x->>'id'<>p_city_id
 ),true);
 v_next := jsonb_set(v_next,'{entrance_sites}',(
  SELECT coalesce(jsonb_agg(x ORDER BY pos),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_next->'entrance_sites','[]'::jsonb)) WITH ORDINALITY AS e(x,pos)
  WHERE x->>'city_id'<>p_city_id AND coalesce(x->>'tour_id','')<>ALL(v_tour_ids)
 ),true);
 v_next := jsonb_set(v_next,'{activity_destinations}',(
  SELECT coalesce(jsonb_agg(x ORDER BY pos),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_next->'activity_destinations','[]'::jsonb)) WITH ORDINALITY AS e(x,pos)
  WHERE x->>'id'<>p_city_id
 ),true);
 v_next := jsonb_set(v_next,'{activities}',(
  SELECT coalesce(jsonb_agg(x ORDER BY pos),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_next->'activities','[]'::jsonb)) WITH ORDINALITY AS e(x,pos)
  WHERE x->>'destination_id'<>p_city_id
 ),true);
 v_next := jsonb_set(v_next,'{guide_cities}',(
  SELECT coalesce(jsonb_agg(x ORDER BY pos),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_next->'guide_cities','[]'::jsonb)) WITH ORDINALITY AS e(x,pos)
  WHERE x #>> '{}' <> v_city.name
 ),true);
 v_next := jsonb_set(v_next,'{guides}',(
  SELECT coalesce(jsonb_agg(x ORDER BY pos),'[]'::jsonb)
  FROM jsonb_array_elements(coalesce(v_next->'guides','[]'::jsonb)) WITH ORDINALITY AS e(x,pos)
  WHERE coalesce(x->>'city',x->>'destination','')<>v_city.name
    AND coalesce(x->>'tour_id','')<>ALL(v_tour_ids)
 ),true);

 v_new_rev := gen_random_uuid()::text;
 INSERT INTO public.destination_city_retirement_audit
  (actor_id,city_id,city_name,preserved_tour_ids,rev_before,rev_after,before_city,before_master,after_master)
 VALUES(v_actor,p_city_id,v_city.name,v_tour_ids,v_prev_rev,v_new_rev,to_jsonb(v_city),v_master,v_next)
 RETURNING audit_id INTO v_audit;
 UPDATE public.destination_cities
  SET retired_at=v_time,retired_by=v_actor WHERE id=p_city_id;
 UPDATE public.app_master_state
  SET data=v_next,rev=v_new_rev,updated_by=v_actor,updated_at=v_time WHERE id='shared';
 RETURN jsonb_build_object('retired_city_id',p_city_id,'preserved_tours',cardinality(v_tour_ids),
                           'audit_id',v_audit,'rev',v_new_rev,'data',v_next);
END $retire_city$;

REVOKE ALL ON FUNCTION public.retire_destination_city_preserving_history(text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.retire_destination_city_preserving_history(text,text) TO authenticated;
DO $owner$
DECLARE state_owner name;
BEGIN
 SELECT pg_get_userbyid(c.relowner) INTO state_owner
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname='app_master_state';
 IF state_owner IS NULL THEN RAISE EXCEPTION 'Cannot establish audited RPC owner'; END IF;
 EXECUTE format('ALTER TABLE public.destination_city_retirement_audit OWNER TO %I',state_owner);
 EXECUTE format('ALTER FUNCTION public.retire_destination_city_preserving_history(text,text) OWNER TO %I',state_owner);
END $owner$;
