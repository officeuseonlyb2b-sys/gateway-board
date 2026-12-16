-- ROLLBACK-ONLY negative tests. Run ONLY against crm_archive_isolated_20261201.
-- No live data mutations permitted. Requires the Tour archive migration in the clone.
\set ON_ERROR_STOP on
BEGIN;

DO $block$
BEGIN
  IF current_database() <> 'crm_archive_isolated_20261201' THEN
    RAISE EXCEPTION 'STOP: negative tests are restricted to the isolated clone';
  END IF;
  IF to_regprocedure('public.set_destination_tours_archived(text[],text,text,jsonb,text,boolean)') IS NULL THEN
    RAISE EXCEPTION 'STOP: archive migration not installed in isolated clone';
  END IF;
END $block$;

SELECT employee.data->>'auth_user_id' AS admin_uid
FROM public.crm_employees employee
JOIN auth.users u ON u.id::text=employee.data->>'auth_user_id'
WHERE employee.data->>'role'='Super Admin'
  AND employee.data->>'active'='true'
  AND employee.data->>'account_status'='Active'
  AND coalesce(employee.data->>'employee_status','')<>'Exited'
ORDER BY employee.data->>'auth_user_id'
LIMIT 1
\gset

SELECT t.id AS sample_id, t.city_id AS sample_city, t.updated_at::text AS sample_ts
FROM public.destination_tours t
JOIN public.destination_tour_code_aliases history ON history.tour_id=t.id
WHERE t.archived_at IS NULL ORDER BY t.id LIMIT 1
\gset

SELECT rev AS sample_rev, md5(data::text) AS data_hash
FROM public.app_master_state WHERE id='shared'
\gset

SELECT count(*) AS audit_count FROM public.destination_tour_archive_audit \gset

SELECT set_config('test.arc_id', :'sample_id',true),
       set_config('test.arc_city', :'sample_city',true),
       set_config('test.arc_ts', :'sample_ts',true),
       set_config('test.arc_rev', :'sample_rev',true),
       set_config('request.jwt.claim.sub', :'admin_uid',true);

DO $check$
DECLARE
  id text := current_setting('test.arc_id');
  city text := current_setting('test.arc_city');
  ts text := current_setting('test.arc_ts');
  rev text := current_setting('test.arc_rev');
  rejected boolean;
  msg text;
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'FAIL: linked Super Admin fixture is not authorized';
  END IF;

  rejected:=false;
  BEGIN
    PERFORM public.set_destination_tours_archived(ARRAY[id], 'wrong-city-id',rev,
      jsonb_build_object(id,ts),'Bad destination must fail',false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg LIKE 'Tours must belong to the selected destination%' THEN rejected:=true;
    ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL: wrong destination was accepted'; END IF;
  RAISE NOTICE 'PASS: wrong destination rejected';

  rejected:=false;
  BEGIN
    PERFORM public.set_destination_tours_archived(ARRAY[id],city,'deliberately-stale-revision',
      jsonb_build_object(id,ts),'Stale rev must fail',false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg LIKE 'Shared master data changed since preview%' THEN rejected:=true;
    ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL: stale revision was accepted'; END IF;
  RAISE NOTICE 'PASS: stale revision rejected';

  rejected:=false;
  BEGIN
    PERFORM public.set_destination_tours_archived(ARRAY[id],city,rev,
      jsonb_build_object(id,'2000-01-01T00:00:00+00:00'),'Stale timestamp must fail',false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg LIKE 'Tours changed since preview%' THEN rejected:=true;
    ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL: stale timestamp was accepted'; END IF;
  RAISE NOTICE 'PASS: stale timestamp rejected';

  rejected:=false;
  BEGIN
    PERFORM public.set_destination_tours_archived('{}'::text[],city,rev,'{}'::jsonb,
      'Empty targets must fail',false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg LIKE 'Select between 1 and 200 valid tours%' THEN rejected:=true;
    ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL: empty selection was accepted'; END IF;
  RAISE NOTICE 'PASS: empty selection rejected';

  rejected:=false;
  BEGIN
    PERFORM public.set_destination_tours_archived(
      (SELECT array_agg('synthetic-bad-id-'||n) FROM generate_series(1,201) AS n), city,rev,'{}'::jsonb,
      'Oversized selection must fail',false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg LIKE 'Select between 1 and 200 valid tours%' THEN rejected:=true;
    ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL: >200 selection was accepted'; END IF;
  RAISE NOTICE 'PASS: oversized selection rejected';

  rejected:=false;
  BEGIN
    PERFORM public.set_destination_tours_archived(ARRAY[id],city,rev,
      jsonb_build_object(id,ts),'   ',false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg LIKE 'Provide an archive reason%' THEN rejected:=true;
    ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL: blank archive reason was accepted'; END IF;
  RAISE NOTICE 'PASS: blank archive reason rejected';

  rejected:=false;
  BEGIN
    PERFORM public.set_destination_tours_archived(ARRAY[id],city,rev,
      jsonb_build_object(id,ts),'',true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg LIKE 'Tours must belong to the selected destination%' THEN rejected:=true;
    ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL: restore of active Tour was accepted'; END IF;
  RAISE NOTICE 'PASS: restoring non-archived Tour rejected';
END $check$;

-- Exercise RLS and trigger as the actual API role, not the database owner.
SET LOCAL ROLE authenticated;
DO $guard$
DECLARE
  rejected boolean:=false;
  msg text;
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'FAIL: API role with linked JWT is not authorized';
  END IF;

  BEGIN
    UPDATE public.destination_tours
      SET archived_at=clock_timestamp(),archived_reason='unreviewed direct update'
      WHERE id=current_setting('test.arc_id');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg=MESSAGE_TEXT;
    IF msg LIKE 'Tour archive changes require the authenticated archive RPC%'
       OR msg LIKE 'permission denied%' THEN
      rejected:=true;
    ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'FAIL: direct archive via API table UPDATE succeeded'; END IF;
  RAISE NOTICE 'PASS: direct table archive blocked for authenticated API role';
END $guard$;
RESET ROLE;

SELECT
  (SELECT md5(data::text) FROM public.app_master_state WHERE id='shared')=:'data_hash' AS master_unchanged,
  (SELECT count(*) FROM public.destination_tour_archive_audit)=:'audit_count'::bigint AS audit_unchanged,
  (SELECT archived_at IS NULL FROM public.destination_tours WHERE id=:'sample_id') AS tour_unchanged
\gset

\if :master_unchanged
\else
  \echo 'FAIL: master payload changed after negative tests'
  \quit 4
\endif
\if :audit_unchanged
\else
  \echo 'FAIL: audit records unexpectedly changed'
  \quit 4
\endif
\if :tour_unchanged
\else
  \echo 'FAIL: Tour archive status unexpectedly changed'
  \quit 4
\endif

\echo 'PASS: negative authorization, concurrency, scope, cap, reason, restore and direct-write checks'
ROLLBACK;
\echo 'PASS: ROLLBACK; no test changes persisted'
