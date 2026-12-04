-- Authoritative brochure persistence required by the checked-in Edge Functions.
-- No browser role receives direct access to these records.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

ALTER TABLE public.brochure_versions
  ADD COLUMN IF NOT EXISTS route_fingerprint text,
  ADD COLUMN IF NOT EXISTS authoritative_snapshot_hash text;
ALTER TABLE public.brochure_versions
  DROP CONSTRAINT IF EXISTS brochure_versions_snapshot_hash_format;
ALTER TABLE public.brochure_versions
  ADD CONSTRAINT brochure_versions_snapshot_hash_format CHECK (authoritative_snapshot_hash IS NULL OR authoritative_snapshot_hash ~ '^[a-f0-9]{64}$');

CREATE OR REPLACE FUNCTION public.authoritative_jsonb_sha256(p_payload jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog, extensions AS $$
  SELECT encode(extensions.digest(p_payload::text, 'sha256'), 'hex')
$$;
REVOKE ALL ON FUNCTION public.authoritative_jsonb_sha256(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.authoritative_jsonb_sha256(jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.persist_authoritative_brochure_version(
  p_actor uuid, p_brochure jsonb, p_source_quote jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $$
DECLARE v_id uuid; v_brochure_id uuid; v_version integer; v_hash text; v_existing public.brochure_versions%ROWTYPE;
BEGIN
  IF current_user <> 'service_role' AND NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Active linked Super Admin or service workflow required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_employees e WHERE e.data->>'auth_user_id'=p_actor::text AND e.data->>'active'='true' AND e.data->>'account_status'='Active' AND coalesce(e.data->>'employee_status','') <> 'Exited') THEN
    RAISE EXCEPTION 'Active linked employee required';
  END IF;
  BEGIN v_id := (p_brochure->>'id')::uuid; v_brochure_id := (p_brochure->>'brochure_id')::uuid; v_version := (p_brochure->>'version')::integer; EXCEPTION WHEN others THEN RAISE EXCEPTION 'Brochure IDs and version must be valid'; END;
  IF v_version < 1 OR p_brochure->>'source_quote_id' IS NULL OR p_brochure->>'source_quote_hash' IS NULL
     OR p_brochure->>'programme_id' IS NULL OR p_brochure->>'route_fingerprint' IS NULL
     OR p_brochure->>'validity_from' IS NULL OR p_brochure->>'validity_till' IS NULL THEN RAISE EXCEPTION 'Brochure identity and validity are incomplete'; END IF;
  IF p_source_quote->>'id' IS DISTINCT FROM p_brochure->>'source_quote_id' THEN RAISE EXCEPTION 'Source quotation identity mismatch'; END IF;
  v_hash := public.authoritative_jsonb_sha256(p_brochure);
  SELECT * INTO v_existing FROM public.brochure_versions WHERE id=v_id;
  IF FOUND THEN
    IF v_existing.authoritative_snapshot_hash IS DISTINCT FROM v_hash THEN RAISE EXCEPTION 'Brochure version is immutable'; END IF;
    RETURN jsonb_build_object('brochureVersionId', v_existing.id, 'duplicate', true);
  END IF;
  INSERT INTO public.brochure_versions (id, brochure_id, version, status, programme_id, programme_code, name, validity_from, validity_till, source_quote_id, source_quote_hash, snapshot, route_fingerprint, authoritative_snapshot_hash, created_by)
  VALUES (v_id, v_brochure_id, v_version, p_brochure->>'status', p_brochure->>'programme_id', p_brochure->>'programme_code', p_brochure->>'name', (p_brochure->>'validity_from')::date, (p_brochure->>'validity_till')::date, p_brochure->>'source_quote_id', p_brochure->>'source_quote_hash', p_brochure, p_brochure->>'route_fingerprint', v_hash, p_actor);
  RETURN jsonb_build_object('brochureVersionId', v_id, 'duplicate', false);
END $$;
REVOKE ALL ON FUNCTION public.persist_authoritative_brochure_version(uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.persist_authoritative_brochure_version(uuid,jsonb,jsonb) TO service_role;
COMMIT;
