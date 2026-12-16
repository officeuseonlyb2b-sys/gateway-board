\set ON_ERROR_STOP on
-- Run only against a fresh clone of the isolated PostgreSQL fixture.
\set super_admin '9545b143-440b-49bd-b208-e8040f6d249e'
\set ordinary_user '0206b6c5-82e0-4bd3-868c-48f43d90c5ca'

SELECT rev AS initial_rev FROM public.app_master_state WHERE id='shared' \gset
SELECT data->'destination_tours'->0->>'id' AS test_tour_id FROM public.app_master_state WHERE id='shared' \gset
SELECT (SELECT value->>'id' FROM public.app_master_state, jsonb_array_elements(data->'activities') value
        WHERE coalesce(jsonb_array_length(value->'pricing_slabs'),0)=0 LIMIT 1) AS flat_activity_id \gset
SELECT (SELECT value->>'id' FROM public.app_master_state, jsonb_array_elements(data->'activities') value
        WHERE jsonb_typeof(value->'pricing_slabs')='array' AND jsonb_array_length(value->'pricing_slabs')>0 LIMIT 1) AS slab_activity_id \gset
CREATE TEMP TABLE master_state_before AS SELECT data, rev, updated_by FROM public.app_master_state WHERE id='shared';
CREATE TEMP TABLE master_audit_before AS
SELECT count(*) AS audit_count, coalesce(max(audit_id),0) AS audit_id FROM public.costing_master_bulk_audit;

SELECT set_config('bulk_test.initial_rev', :'initial_rev', false);
SELECT set_config('bulk_test.tour_id', :'test_tour_id', false);
SELECT set_config('bulk_test.flat_activity_id', :'flat_activity_id', false);
SELECT set_config('bulk_test.slab_activity_id', :'slab_activity_id', false);

BEGIN;
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_edit_costing_master_rows('entrance_sites', ARRAY['fixture'], '{"is_active":false}'::jsonb, current_setting('bulk_test.initial_rev'));
    RAISE EXCEPTION 'anonymous execute unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
\echo PASS: anonymous execution rejected

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'ordinary_user', true);
DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_edit_costing_master_rows('entrance_sites', ARRAY[current_setting('bulk_test.tour_id')], '{"is_active":false}'::jsonb, current_setting('bulk_test.initial_rev'));
    RAISE EXCEPTION 'ordinary employee unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
\echo PASS: ordinary employee rejected

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
SELECT (public.bulk_edit_costing_master_rows(
  'entrance_sites', ARRAY[:'test_tour_id'], '{"indian_rate":777,"notes":"isolated bulk test"}'::jsonb, :'initial_rev'
)->>'rev') AS rev_after_entrance \gset
\echo PASS: Super Admin entrance fee edit

SELECT (public.bulk_edit_costing_master_rows(
  'guides', ARRAY[:'test_tour_id'], '{"language":"English","rate_1_to_5":555,"is_active":false}'::jsonb, :'rev_after_entrance'
)->>'rev') AS rev_after_guide \gset
\echo PASS: Super Admin guide rate/status edit

SELECT (public.bulk_edit_costing_master_rows(
  'activities', ARRAY[:'flat_activity_id'], '{"description":"isolated bulk test","is_active":false,"indian_price":123}'::jsonb, :'rev_after_guide'
)->>'rev') AS rev_after_activity \gset
\echo PASS: Super Admin flat activity edit

SELECT (public.bulk_edit_costing_master_rows(
  'activities', ARRAY[:'flat_activity_id', :'flat_activity_id'], '{"description":"duplicate IDs deduplicated"}'::jsonb, :'rev_after_activity'
)->>'rev') AS rev_after_duplicate \gset
\echo PASS: duplicate IDs deduplicated

SELECT set_config('bulk_test.current_rev', :'rev_after_duplicate', true);
RESET ROLE;
DO $$
DECLARE tour_id text := current_setting('bulk_test.tour_id'); flat_id text := current_setting('bulk_test.flat_activity_id'); slab_id text := current_setting('bulk_test.slab_activity_id');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_master_state, jsonb_array_elements(data->'entrance_sites') x
    WHERE id='shared' AND x->>'tour_id'=tour_id AND x->>'indian_rate'='777' AND x->>'notes'='isolated bulk test') THEN
    RAISE EXCEPTION 'entrance fee patch not persisted';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_master_state, jsonb_array_elements(data->'guides') x
    WHERE id='shared' AND x->>'tour_id'=tour_id AND x->'language_rates'->'English'->>'rate_1_to_5'='555' AND x->>'is_active'='false') THEN
    RAISE EXCEPTION 'guide patch not persisted';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_master_state, jsonb_array_elements(data->'activities') x
    WHERE id='shared' AND x->>'id'=flat_id AND x->>'description'='duplicate IDs deduplicated' AND x->>'is_active'='false') THEN
    RAISE EXCEPTION 'activity patch or duplicate deduplication not persisted';
  END IF;
  IF (SELECT count(*) FROM public.costing_master_bulk_audit) <> (SELECT audit_count+4 FROM master_audit_before) THEN
    RAISE EXCEPTION 'expected four successful audited updates';
  END IF;
  IF EXISTS (SELECT 1 FROM public.costing_master_bulk_audit a, master_audit_before b
    WHERE a.audit_id > b.audit_id AND a.actor_id IS DISTINCT FROM '9545b143-440b-49bd-b208-e8040f6d249e'::uuid) THEN
    RAISE EXCEPTION 'audit actor mismatch';
  END IF;
  BEGIN
    PERFORM public.bulk_edit_costing_master_rows('activities', ARRAY[flat_id,'missing-activity'], '{"is_active":true}'::jsonb, current_setting('bulk_test.current_rev'));
    RAISE EXCEPTION 'missing ID unexpectedly allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'One or more selected activities no longer exist%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.bulk_edit_costing_master_rows('activities', ARRAY[slab_id], '{"indian_price":900}'::jsonb, current_setting('bulk_test.current_rev'));
    RAISE EXCEPTION 'flat price edit to slab activity unexpectedly allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Flat price bulk edits are not allowed%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.bulk_edit_costing_master_rows('activities', ARRAY[flat_id], '{"is_active":true}'::jsonb, current_setting('bulk_test.initial_rev'));
    RAISE EXCEPTION 'stale revision unexpectedly allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Shared costing master changed since preview%' THEN RAISE; END IF;
  END;
  IF (SELECT rev FROM public.app_master_state WHERE id='shared') IS DISTINCT FROM current_setting('bulk_test.current_rev') THEN
    RAISE EXCEPTION 'a rejected operation changed the shared revision';
  END IF;
END $$;
ROLLBACK;
\echo PASS: missing IDs, slab-price guard, stale revision, audit, and rollback

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.app_master_state s CROSS JOIN master_state_before b
    WHERE s.id='shared' AND (s.data IS DISTINCT FROM b.data OR s.rev IS DISTINCT FROM b.rev OR s.updated_by IS DISTINCT FROM b.updated_by)
  ) THEN RAISE EXCEPTION 'outer rollback did not restore the shared master record'; END IF;
  IF (SELECT count(*) FROM public.costing_master_bulk_audit) <> (SELECT audit_count FROM master_audit_before) THEN
    RAISE EXCEPTION 'outer rollback did not restore the audit log';
  END IF;
END $$;
\echo PASS: shared master state and audit log restored after isolated tests
