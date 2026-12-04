\set ON_ERROR_STOP on
-- Isolated-fixture test only. Run against a fresh clone of the isolated fixture.
\set super_admin '9545b143-440b-49bd-b208-e8040f6d249e'
\set ordinary_user '0206b6c5-82e0-4bd3-868c-48f43d90c5ca'
\set disabled_admin '11111111-1111-4111-8111-111111111111'

CREATE TEMP TABLE bulk_test_tours AS
SELECT id, city_id, tour_code, title, description, updated_at
FROM public.destination_tours
ORDER BY id
LIMIT 2;
DO $$ BEGIN
  IF (SELECT count(*) FROM bulk_test_tours) <> 2 THEN RAISE EXCEPTION 'fixture needs at least two destination tours'; END IF;
END $$;
GRANT SELECT ON bulk_test_tours TO authenticated;
CREATE TEMP TABLE bulk_audit_start AS
SELECT coalesce(max(audit_id), 0) AS audit_id FROM public.destination_tour_bulk_audit;
SELECT id AS test_tour_1 FROM bulk_test_tours ORDER BY id LIMIT 1 \gset
SELECT id AS test_tour_2 FROM bulk_test_tours ORDER BY id OFFSET 1 LIMIT 1 \gset
SELECT set_config('bulk_test.tour_id', :'test_tour_1', false);

-- Anonymous access must fail at the function privilege boundary.
BEGIN;
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_edit_destination_tours(ARRAY['test'], true, 'no', false, NULL, '{}'::jsonb);
    RAISE EXCEPTION 'anonymous access unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
\echo PASS: anonymous execution rejected

-- Linked ordinary employees, disabled Super Admin clones, and unlinked users fail authorization.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'ordinary_user', true);
DO $$
DECLARE tour_id text := current_setting('bulk_test.tour_id');
BEGIN
  BEGIN
    PERFORM public.bulk_edit_destination_tours(ARRAY[tour_id], true, 'no', false, NULL, '{}'::jsonb);
    RAISE EXCEPTION 'ordinary user unexpectedly allowed';
  EXCEPTION WHEN others THEN
    IF SQLERRM NOT LIKE 'Only an active linked Super Admin%' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
\echo PASS: ordinary employee rejected

BEGIN;
-- The fixture enforces one Super Admin globally. Temporarily remove that
-- fixture-only uniqueness index inside this rollback-only transaction so a
-- separate inactive identity can be tested without touching the protected row.
DROP INDEX public.crm_employees_one_super_admin;
INSERT INTO public.crm_employees(id, data)
SELECT 'bulk-edit-disabled-admin-clone',
       data || jsonb_build_object(
         'id', 'bulk-edit-disabled-admin-clone',
         'name', 'Disposable Disabled Bulk-Test Admin',
         'auth_user_id', :'disabled_admin',
         'employee_code', 'BULK-TEST-DISABLED',
         'email', 'bulk-test-disabled@invalid.local',
         'auth_login_email', 'bulk-test-disabled@invalid.local',
         'active', false,
         'account_status', 'Active',
         'employee_status', 'Active'
       )
FROM public.crm_employees
WHERE data->>'auth_user_id' = :'super_admin';
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.crm_employees
    WHERE data->>'auth_user_id' = '11111111-1111-4111-8111-111111111111'
      AND data->>'role' = 'Super Admin' AND data->>'active' = 'false'
  ) THEN RAISE EXCEPTION 'disabled-admin clone was not created'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'disabled_admin', true);
DO $$
DECLARE tour_id text := current_setting('bulk_test.tour_id');
BEGIN
  BEGIN
    PERFORM public.bulk_edit_destination_tours(ARRAY[tour_id], true, 'no', false, NULL, '{}'::jsonb);
    RAISE EXCEPTION 'disabled Super Admin unexpectedly allowed';
  EXCEPTION WHEN others THEN
    IF SQLERRM NOT LIKE 'Only an active linked Super Admin%' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
\echo PASS: disabled disposable admin rejected; uniqueness index and protected fixture restored untouched

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE tour_id text := current_setting('bulk_test.tour_id');
BEGIN
  BEGIN
    PERFORM public.bulk_edit_destination_tours(ARRAY[tour_id], true, 'no', false, NULL, '{}'::jsonb);
    RAISE EXCEPTION 'unlinked user unexpectedly allowed';
  EXCEPTION WHEN others THEN
    IF SQLERRM NOT LIKE 'Only an active linked Super Admin%' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
\echo PASS: unlinked user rejected

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
SELECT count(*) AS title_only_updated
FROM public.bulk_edit_destination_tours(
  ARRAY(SELECT id FROM bulk_test_tours), true, 'Bulk edit title', false, NULL,
  (SELECT jsonb_object_agg(id, to_jsonb(updated_at)#>>'{}') FROM bulk_test_tours)
);
COMMIT;
\echo PASS: active linked Super Admin title-only update

DO $$
DECLARE changed integer;
BEGIN
  SELECT count(*) INTO changed FROM public.destination_tours t JOIN bulk_test_tours b USING (id)
  WHERE t.title = 'Bulk edit title' AND t.description IS NOT DISTINCT FROM b.description
    AND t.tour_code = b.tour_code AND t.city_id = b.city_id AND t.updated_at > b.updated_at;
  IF changed <> 2 THEN RAISE EXCEPTION 'title-only edit altered protected fields or missed rows'; END IF;
END $$;

SELECT jsonb_object_agg(id, to_jsonb(updated_at)#>>'{}') AS expected_updated_at
FROM public.destination_tours WHERE id IN (SELECT id FROM bulk_test_tours) \gset description_
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
SELECT count(*) AS description_only_updated
FROM public.bulk_edit_destination_tours(
  ARRAY(SELECT id FROM bulk_test_tours), false, NULL, true, 'Bulk edit description',
  :'description_expected_updated_at'::jsonb
);
COMMIT;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.destination_tours t JOIN bulk_test_tours b USING (id)
      WHERE t.title = 'Bulk edit title' AND t.description = 'Bulk edit description'
        AND t.tour_code = b.tour_code AND t.city_id = b.city_id AND t.updated_at > b.updated_at) <> 2 THEN
    RAISE EXCEPTION 'description-only edit altered protected fields or missed rows';
  END IF;
END $$;
\echo PASS: description-only update

SELECT jsonb_object_agg(id, to_jsonb(updated_at)#>>'{}') AS expected_updated_at
FROM public.destination_tours WHERE id = :'test_tour_1' \gset duplicate_
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
SELECT count(*) AS duplicate_ids_deduplicated
FROM public.bulk_edit_destination_tours(
  ARRAY[:'test_tour_1', :'test_tour_1'],
  true, 'Bulk edit both fields', true, 'Both fields updated',
  :'duplicate_expected_updated_at'::jsonb
);
COMMIT;
\echo PASS: duplicate IDs deduplicated

SELECT jsonb_object_agg(id, to_jsonb(updated_at)#>>'{}') AS expected_updated_at
FROM public.destination_tours WHERE id IN (SELECT id FROM bulk_test_tours) \gset combined_
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
SELECT count(*) AS combined_update
FROM public.bulk_edit_destination_tours(
  ARRAY(SELECT id FROM bulk_test_tours), true, 'Combined edit title', true, 'Combined edit description',
  :'combined_expected_updated_at'::jsonb
);
COMMIT;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.destination_tours t JOIN bulk_test_tours b USING (id)
      WHERE t.title = 'Combined edit title' AND t.description = 'Combined edit description'
        AND t.tour_code = b.tour_code AND t.city_id = b.city_id AND t.updated_at > b.updated_at) <> 2 THEN
    RAISE EXCEPTION 'combined edit failed or altered protected fields';
  END IF;
END $$;
\echo PASS: combined update and ID/Tour Code preservation

CREATE TEMP TABLE bulk_failure_snapshot AS
SELECT t.id, t.title, t.description, t.updated_at
FROM public.destination_tours t JOIN bulk_test_tours b USING (id);
CREATE TEMP TABLE bulk_failure_audit_count AS
SELECT count(*) AS n FROM public.destination_tour_bulk_audit WHERE action = 'edit';

BEGIN;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
DO $$
DECLARE id1 text := current_setting('bulk_test.tour_id'); before_title text;
BEGIN
  BEGIN
    PERFORM public.bulk_edit_destination_tours(ARRAY[]::text[], true, 'no', false, NULL, '{}'::jsonb);
    RAISE EXCEPTION 'empty selection unexpectedly allowed';
  EXCEPTION WHEN others THEN IF SQLERRM NOT LIKE 'Select between 1 and 200 tours' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.bulk_edit_destination_tours(array_fill(id1, ARRAY[201]), true, 'no', false, NULL, '{}'::jsonb);
    RAISE EXCEPTION 'over-limit selection unexpectedly allowed';
  EXCEPTION WHEN others THEN IF SQLERRM NOT LIKE 'Select between 1 and 200 tours' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.bulk_edit_destination_tours(ARRAY[id1, 'missing-tour-id'], true, 'no', false, NULL, '{}'::jsonb);
    RAISE EXCEPTION 'nonexistent tour unexpectedly allowed';
  EXCEPTION WHEN others THEN IF SQLERRM NOT LIKE 'One or more selected tours no longer exist' THEN RAISE; END IF; END;
  SELECT title INTO before_title FROM bulk_failure_snapshot WHERE id = id1;
  IF (SELECT title FROM public.destination_tours WHERE id=id1) IS DISTINCT FROM before_title THEN RAISE EXCEPTION 'partial update occurred'; END IF;
  BEGIN
    PERFORM public.bulk_edit_destination_tours(
      ARRAY[id1], true, 'stale write', false, NULL,
      (SELECT jsonb_build_object(id, to_jsonb(updated_at)#>>'{}') FROM bulk_test_tours WHERE id = id1)
    );
    RAISE EXCEPTION 'stale write unexpectedly allowed';
  EXCEPTION WHEN others THEN IF SQLERRM NOT LIKE 'One or more tours changed since preview%' THEN RAISE; END IF; END;
END $$;
COMMIT;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.destination_tours t JOIN bulk_failure_snapshot b USING (id)
    WHERE t.title IS DISTINCT FROM b.title OR t.description IS DISTINCT FROM b.description OR t.updated_at IS DISTINCT FROM b.updated_at
  ) THEN RAISE EXCEPTION 'failed bulk request changed some selected rows'; END IF;
  IF (SELECT count(*) FROM public.destination_tour_bulk_audit WHERE action = 'edit') <> (SELECT n FROM bulk_failure_audit_count) THEN
    RAISE EXCEPTION 'failed bulk request wrote an audit row';
  END IF;
END $$;
\echo PASS: missing IDs, stale timestamp rejection, and all-or-nothing behavior

CREATE TEMP TABLE bulk_rollback_snapshot AS
SELECT t.id, t.title, t.description, t.updated_at
FROM public.destination_tours t WHERE t.id = :'test_tour_1';
CREATE TEMP TABLE bulk_rollback_audit_count AS
SELECT count(*) AS n FROM public.destination_tour_bulk_audit WHERE action = 'edit';
SELECT jsonb_object_agg(id, to_jsonb(updated_at)#>>'{}') AS expected_updated_at
FROM public.destination_tours WHERE id = :'test_tour_1' \gset rollback_
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
SELECT count(*) FROM public.bulk_edit_destination_tours(
  ARRAY[:'test_tour_1'], true, 'This transaction will roll back', false, NULL,
  :'rollback_expected_updated_at'::jsonb
);
ROLLBACK;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.destination_tours t JOIN bulk_rollback_snapshot b USING (id)
    WHERE t.title IS DISTINCT FROM b.title OR t.description IS DISTINCT FROM b.description OR t.updated_at IS DISTINCT FROM b.updated_at
  ) THEN RAISE EXCEPTION 'transaction rollback did not restore tour values'; END IF;
  IF (SELECT count(*) FROM public.destination_tour_bulk_audit WHERE action = 'edit') <> (SELECT n FROM bulk_rollback_audit_count) THEN
    RAISE EXCEPTION 'transaction rollback did not restore audit rows';
  END IF;
END $$;
\echo PASS: transaction rollback restores rows and audit log

DO $$
DECLARE start_id bigint; new_audits integer; invalid_audits integer;
BEGIN
  SELECT audit_id INTO start_id FROM bulk_audit_start;
  SELECT count(*) INTO new_audits FROM public.destination_tour_bulk_audit WHERE action = 'edit' AND audit_id > start_id;
  SELECT count(*) INTO invalid_audits FROM public.destination_tour_bulk_audit
  WHERE action = 'edit' AND audit_id > start_id AND (actor_id IS DISTINCT FROM '9545b143-440b-49bd-b208-e8040f6d249e'::uuid
    OR result->>'updated_count' IS NULL OR jsonb_array_length(result->'after') <> cardinality(tour_ids)
    OR detail->'before' IS NULL);
  IF new_audits <> 4 OR invalid_audits <> 0 THEN
    RAISE EXCEPTION 'expected four complete Super Admin audit records; found % records, % invalid', new_audits, invalid_audits;
  END IF;
END $$;
\echo PASS: four successful audit records include before/after results; rejected/rolled-back edits are absent

SELECT audit_id, action, actor_id, tour_ids, detail, result
FROM public.destination_tour_bulk_audit
WHERE action='edit' AND audit_id > (SELECT audit_id FROM bulk_audit_start)
ORDER BY audit_id;

SELECT p.proname, r.rolname AS owner, p.proconfig, p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner
WHERE n.nspname='public' AND p.proname='bulk_edit_destination_tours';
