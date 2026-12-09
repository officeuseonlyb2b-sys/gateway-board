-- STAGING ONLY: Fix the Brochure persistence service-role gate without
-- broadening RPC permissions or changing any CRM employee/approval records.
--
-- Regression: SECURITY DEFINER changes current_user to the function OWNER
-- (supabase_admin), even when PostgREST authenticated the RPC as service_role.
-- The prior guard therefore raised "Active linked Super Admin or service
-- workflow required" for a valid protected Edge Function call.
--
-- The replacement reads the signed request JWT role established by PostgREST.
-- Only service_role has EXECUTE on this RPC; p_actor must still be an active,
-- linked CRM employee. No pricing is approved or published here.
BEGIN;

DO $migration$
DECLARE
  v_proc_oid oid := to_regprocedure('public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)');
  v_definition text;
  v_old text := $old$current_user <> 'service_role'$old$;
  v_new text := $new$coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') <> 'service_role'$new$;
  v_security_definer boolean;
  v_function_owner text;
BEGIN
  IF current_database() <> 'crm_migration_test' OR current_user <> 'supabase_admin' THEN
    RAISE EXCEPTION 'STOP: This RPC repair must run only as supabase_admin on crm_migration_test.';
  END IF;
  IF v_proc_oid IS NULL THEN
    RAISE EXCEPTION 'STOP: Authoritative Brochure persistence RPC does not exist.';
  END IF;
  SELECT p.prosecdef, pg_get_userbyid(p.proowner), pg_get_functiondef(p.oid)
    INTO v_security_definer, v_function_owner, v_definition
    FROM pg_proc p WHERE p.oid = v_proc_oid;
  IF v_security_definer IS DISTINCT FROM true OR v_function_owner <> current_user THEN
    RAISE EXCEPTION 'STOP: RPC security-definer owner does not match reviewed staging environment.';
  END IF;

  -- This permission boundary MUST remain intact; never grant to browsers.
  IF NOT has_function_privilege('service_role', v_proc_oid, 'EXECUTE')
    OR has_function_privilege('anon', v_proc_oid, 'EXECUTE')
    OR has_function_privilege('authenticated', v_proc_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'STOP: Authoritative Brochure RPC EXECUTE grants differ from the service-role-only contract.';
  END IF;

  IF position('Active linked Super Admin or service workflow required' IN v_definition) = 0
    OR position('Active linked employee required' IN v_definition) = 0
    OR position('public.is_linked_super_admin()' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'STOP: RPC actor security conditions differ; no replacement applied.';
  END IF;

  IF position(v_new IN v_definition) > 0 AND position(v_old IN v_definition) = 0 THEN
    RAISE NOTICE 'PASS: Service-role JWT authorization guard already repaired.';
  ELSE
    IF position(v_old IN v_definition) = 0
       OR (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
      RAISE EXCEPTION 'STOP: Expected unique legacy owner-based RPC check not found.';
    END IF;
    EXECUTE replace(v_definition, v_old, v_new);
    RAISE NOTICE 'PASS: Replaced SECURITY DEFINER current_user check with signed PostgREST role check.';
  END IF;

  -- CREATE OR REPLACE must preserve SECURITY DEFINER and grant boundaries.
  SELECT p.prosecdef, pg_get_functiondef(p.oid)
    INTO v_security_definer, v_definition
    FROM pg_proc p WHERE p.oid = v_proc_oid;
  IF v_security_definer IS DISTINCT FROM true
    OR position(v_new IN v_definition) = 0
    OR has_function_privilege('anon', v_proc_oid, 'EXECUTE')
    OR has_function_privilege('authenticated', v_proc_oid, 'EXECUTE')
    OR NOT has_function_privilege('service_role', v_proc_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'STOP: Post-update RPC authorization verification failed; rolling back.';
  END IF;
END $migration$;

COMMIT;
NOTIFY pgrst, 'reload schema';
