-- Run ONLY against the isolated clone. All changes are rolled back.
-- Do NOT run against crm_migration_test or any production database.
\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF current_database() <> 'crm_archive_isolated_20261201' THEN
    RAISE EXCEPTION 'STOP: this test is restricted to crm_archive_isolated_20261201';
  END IF;
  IF to_regclass('public.destination_tour_archive_audit') IS NULL THEN
    RAISE EXCEPTION 'Archive migration is not installed in this clone';
  END IF;
END $$;

-- Select a linked and active Super Admin. Do not print their identifier.
SELECT employee.data->>'auth_user_id' AS test_admin_uid
FROM public.crm_employees employee
JOIN auth.users u ON u.id::text = employee.data->>'auth_user_id'
WHERE employee.data->>'role'='Super Admin'
  AND employee.data->>'active'='true'
  AND employee.data->>'account_status'='Active'
  AND coalesce(employee.data->>'employee_status','')<>'Exited'
ORDER BY employee.data->>'auth_user_id'
LIMIT 1
\gset

-- Existing historical-code Tour is a relevant test fixture.
SELECT t.id AS test_tour_id,
       t.city_id AS test_city_id,
       t.updated_at::text AS test_updated_at
FROM public.destination_tours t
JOIN public.destination_tour_code_aliases a ON a.tour_id=t.id
WHERE t.archived_at IS NULL
ORDER BY t.id
LIMIT 1
\gset

-- Snapshot all non-Tour catalogue keys, plus Tour Code history.
SELECT rev AS test_rev,
       md5((data - 'destination_tours')::text) AS original_non_tour_hash
FROM public.app_master_state WHERE id='shared'
\gset

SELECT count(*) AS original_alias_count FROM public.destination_tour_code_aliases \gset
SELECT count(*) AS original_code_history_count FROM public.destination_tour_code_audit \gset
SELECT count(*) AS original_tour_count FROM public.destination_tours \gset
SELECT count(*) AS original_audit_count FROM public.destination_tour_archive_audit \gset

-- Simulate the JWT sub claim of the linked Super Admin without sharing tokens.
SELECT set_config('request.jwt.claim.sub', :'test_admin_uid', true) IS NOT NULL AS jwt_set;
DO $$
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Admin identity cannot authenticate in isolated clone';
  END IF;
END $$;

-- Unauthorized identity must be rejected BEFORE any master mutation.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true) IS NOT NULL AS negative_jwt_set;
DO $$
BEGIN
  BEGIN
    PERFORM public.set_destination_tours_archived(
      ARRAY['not-a-real-tour'], 'not-a-real-city', 'invalid', '{}'::jsonb,
      'Unauthorized operation must be denied', false
    );
    RAISE EXCEPTION 'FAIL: unauthenticated caller unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: unlinked identity rejected (SQLSTATE 42501)';
  END;
END $$;

SELECT set_config('request.jwt.claim.sub', :'test_admin_uid', true) IS NOT NULL AS jwt_restored;

-- Archive the historical-code Tour, inside an uncommitted transaction.
SELECT (public.set_destination_tours_archived(
  ARRAY[:'test_tour_id'], :'test_city_id', :'test_rev',
  jsonb_build_object(:'test_tour_id', :'test_updated_at'),
  'Automated isolated-clone archive rollback test', false
)->>'updated_count')::integer AS archived_count
\gset

DO $$
BEGIN
  IF (SELECT count(*) FROM public.destination_tours
      WHERE archived_at IS NOT NULL) <> 1 THEN
    RAISE EXCEPTION 'FAIL: expected one archived Tour';
  END IF;
  IF (SELECT count(*) FROM public.destination_tour_archive_audit
      WHERE action='archive') <> 1 THEN
    RAISE EXCEPTION 'FAIL: expected one archive audit row';
  END IF;
END $$;
\echo 'PASS: historical-code Tour archived with audit record'

-- Restore the exact Tour, using a fresh rev/timestamp.
SELECT rev AS after_archive_rev FROM public.app_master_state WHERE id='shared' \gset
SELECT updated_at::text AS after_archive_updated_at
FROM public.destination_tours WHERE id=:'test_tour_id' \gset

SELECT (public.set_destination_tours_archived(
  ARRAY[:'test_tour_id'], :'test_city_id', :'after_archive_rev',
  jsonb_build_object(:'test_tour_id', :'after_archive_updated_at'), '', true
)->>'updated_count')::integer AS restored_count
\gset

-- Fail the test if any non-Tour master data changed; snapshots are in psql variables.
SELECT
  (SELECT md5((data - 'destination_tours')::text) FROM public.app_master_state WHERE id='shared') = :'original_non_tour_hash' AS non_tour_unchanged,
  (SELECT count(*) FROM public.destination_tour_code_aliases) = :'original_alias_count'::bigint AS aliases_unchanged,
  (SELECT count(*) FROM public.destination_tour_code_audit) = :'original_code_history_count'::bigint AS code_history_unchanged,
  (SELECT count(*) FROM public.destination_tours) = :'original_tour_count'::bigint AS tour_count_unchanged,
  (SELECT count(*) FROM public.destination_tours WHERE id=:'test_tour_id' AND archived_at IS NULL) = 1 AS restored_active,
  (SELECT count(*) FROM public.destination_tour_archive_audit) = :'original_audit_count'::bigint + 2 AS audit_count_increased
\gset

\if :non_tour_unchanged
\else
  \echo 'FAIL: non-Tour catalogue differs'
  \quit 4
\endif
\if :aliases_unchanged
\else
  \echo 'FAIL: aliases changed'
  \quit 4
\endif
\if :code_history_unchanged
\else
  \echo 'FAIL: code history changed'
  \quit 4
\endif
\if :tour_count_unchanged
\else
  \echo 'FAIL: Tour count changed'
  \quit 4
\endif
\if :restored_active
\else
  \echo 'FAIL: Tour not restored'
  \quit 4
\endif
\if :audit_count_increased
\else
  \echo 'FAIL: archive/restore audit history missing'
  \quit 4
\endif

\echo 'PASS: archive and restore, Super Admin gate, Hotel/Fee/Guide/non-Tour master invariance, historical code preservation'
ROLLBACK;
\echo 'PASS: ROLLBACK completed; isolated test data returned to original state'
