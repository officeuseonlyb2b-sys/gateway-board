-- Generic Add City reactivation for v4 hidden/retired destinations (v5.1).
-- This is NOT physical erasure. Historic City IDs/Tours/quotations remain unchanged.
-- An audited, Super-Admin-only RPC makes "Add City" work after a v4 removal.
DO $preflight$
BEGIN
 IF to_regclass('public.destination_cities') IS NULL OR
    to_regclass('public.app_master_state') IS NULL OR
    to_regprocedure('public.is_linked_super_admin()') IS NULL THEN
   RAISE EXCEPTION 'CRM destination prerequisites missing';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.destination_cities'::regclass
    AND attname='retired_at' AND NOT attisdropped) THEN
   RAISE EXCEPTION 'Required v3/v4 destination retirement schema not installed';
 END IF;
END $preflight$;

CREATE TABLE IF NOT EXISTS public.destination_city_reactivation_audit (
 audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id uuid NOT NULL,
 city_id text NOT NULL,
 city_name text NOT NULL,
 rev_before text NOT NULL,
 rev_after text NOT NULL,
 before_city jsonb NOT NULL,
 before_master jsonb NOT NULL,
 after_master jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.destination_city_reactivation_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.destination_city_reactivation_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.destination_city_reactivation_audit TO authenticated;
GRANT ALL ON public.destination_city_reactivation_audit TO service_role;
DROP POLICY IF EXISTS destination_city_reactivation_audit_superadmin ON public.destination_city_reactivation_audit;
CREATE POLICY destination_city_reactivation_audit_superadmin ON public.destination_city_reactivation_audit
 FOR SELECT TO authenticated USING (public.is_linked_super_admin());

CREATE OR REPLACE FUNCTION public.reactivate_retired_destination_city_v5(
 p_city_name text,
 p_expected_rev text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $restore$
DECLARE
 v_city_name text := btrim(coalesce(p_city_name,''));
 v_master jsonb;
 v_rev text;
 v_next jsonb;
 v_next_rev text;
 v_city_id text;
 v_city public.destination_cities%ROWTYPE;
 v_actor uuid := auth.uid();
 v_active_count int;
 v_retired_count int;
 v_audit bigint;
BEGIN
 IF v_actor IS NULL OR NOT public.is_linked_super_admin() THEN
  RAISE EXCEPTION 'Only a linked Super Admin may re-add a retired destination' USING ERRCODE='42501';
 END IF;
 IF v_city_name='' OR length(v_city_name)>160 THEN
  RAISE EXCEPTION 'Valid City name required';
 END IF;
 SELECT data,rev INTO v_master,v_rev FROM public.app_master_state WHERE id='shared' FOR UPDATE;
 IF NOT FOUND OR v_rev IS DISTINCT FROM p_expected_rev THEN
  RAISE EXCEPTION 'Master changed; refresh and retry';
 END IF;
 SELECT count(*) FILTER (WHERE nullif(c->>'retired_at','') IS NULL),
        count(*) FILTER (WHERE nullif(c->>'retired_at','') IS NOT NULL)
 INTO v_active_count,v_retired_count
 FROM jsonb_array_elements(coalesce(v_master->'destination_cities','[]'::jsonb)) c
 WHERE lower(btrim(c->>'name'))=lower(v_city_name);
 IF v_active_count>0 THEN RAISE EXCEPTION 'City already exists'; END IF;
 IF v_retired_count=0 THEN
  -- No previously hidden City: caller may create an entirely new City normally.
  -- Block inconsistent legacy records instead of silently manufacturing new IDs.
  IF EXISTS (SELECT 1 FROM public.destination_cities c
    WHERE lower(btrim(c.name))=lower(v_city_name)) THEN
   RAISE EXCEPTION 'City already exists in relational catalogue; refresh and retry';
  END IF;
  RETURN jsonb_build_object('not_retired',true,'rev',v_rev);
 END IF;
 IF v_retired_count<>1 THEN
  RAISE EXCEPTION 'Retired City lookup is ambiguous; refresh and retry';
 END IF;
 SELECT c->>'id' INTO v_city_id
 FROM jsonb_array_elements(coalesce(v_master->'destination_cities','[]'::jsonb)) c
 WHERE lower(btrim(c->>'name'))=lower(v_city_name) AND nullif(c->>'retired_at','') IS NOT NULL;
 SELECT * INTO v_city FROM public.destination_cities WHERE id=v_city_id FOR UPDATE;
 IF NOT FOUND OR lower(btrim(v_city.name))<>lower(v_city_name) THEN
  RAISE EXCEPTION 'Historical City record changed; no reactivation performed';
 END IF;
 IF EXISTS (SELECT 1 FROM public.destination_cities c
   WHERE c.id<>v_city_id AND lower(btrim(c.name))=lower(v_city_name) AND c.retired_at IS NULL) THEN
  RAISE EXCEPTION 'Another active City already uses this name';
 END IF;
 -- Preserve the ORIGINAL City ID and all linked history, Tour Codes and quoted data.
 -- Change only its retirement status in the relational and shared master rows.
 v_next := jsonb_set(v_master,'{destination_cities}',(
   SELECT coalesce(jsonb_agg(
     CASE WHEN c->>'id'=v_city_id THEN c-'retired_at'-'retired_by' ELSE c END
     ORDER BY ord),'[]'::jsonb)
   FROM jsonb_array_elements(coalesce(v_master->'destination_cities','[]'::jsonb))
     WITH ORDINALITY AS rows(c,ord)
 ),true);
 v_next_rev := gen_random_uuid()::text;
 INSERT INTO public.destination_city_reactivation_audit
  (actor_id,city_id,city_name,rev_before,rev_after,before_city,before_master,after_master)
 VALUES(v_actor,v_city_id,v_city.name,v_rev,v_next_rev,to_jsonb(v_city),v_master,v_next)
 RETURNING audit_id INTO v_audit;
 -- v4 never changed the relational City row: preserve it and all linked records.
 UPDATE public.app_master_state SET data=v_next,rev=v_next_rev,
  updated_by=v_actor,updated_at=clock_timestamp() WHERE id='shared';
 RETURN jsonb_build_object('reactivated_city_id',v_city_id,
   'audit_id',v_audit,'rev',v_next_rev,'data',v_next);
END $restore$;

REVOKE ALL ON FUNCTION public.reactivate_retired_destination_city_v5(text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reactivate_retired_destination_city_v5(text,text) TO authenticated;
DO $owner$
DECLARE master_owner name;
BEGIN
 SELECT pg_get_userbyid(relowner) INTO master_owner
 FROM pg_class WHERE oid='public.app_master_state'::regclass;
 IF master_owner IS NULL THEN RAISE EXCEPTION 'Cannot establish owner for audited City reactivation'; END IF;
 EXECUTE format('ALTER TABLE public.destination_city_reactivation_audit OWNER TO %I',master_owner);
 EXECUTE format('ALTER FUNCTION public.reactivate_retired_destination_city_v5(text,text) OWNER TO %I',master_owner);
END $owner$;