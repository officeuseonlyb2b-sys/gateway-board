\set ON_ERROR_STOP on
-- Guarded, rollback-only integration test. Run only on this named isolated clone.
\set test_db 'crm_master_bulk_edit_20261201_copilot_01'
SELECT current_database() = :'test_db' AS isolated_database \gset
\if :isolated_database
\else
  \echo Refusing to run destructive-operation tests outside the named isolated clone.
  \quit 3
\endif
\set super_admin '9545b143-440b-49bd-b208-e8040f6d249e'
\set ordinary_user '0206b6c5-82e0-4bd3-868c-48f43d90c5ca'
\set disabled_admin '11111111-1111-4111-8111-111111111111'
\set city_id 'dc_bulk_delete_test_city'
\set dep_city_id 'dc_bulk_delete_dependency_city'
\set tour_selected 'dt_bulk_delete_selected'
\set tour_all 'dt_bulk_delete_all'
\set tour_dependency 'dt_bulk_delete_dependency'
\set tour_cascade 'dt_bulk_delete_cascade'
\set entrance_selected 'entrance_bulk_delete_selected'
\set entrance_all 'entrance_bulk_delete_all'
\set guide_selected 'guide_bulk_delete_selected'
\set guide_all 'guide_bulk_delete_all'
\set entrance_cascade 'entrance_bulk_delete_cascade'
\set guide_cascade 'guide_bulk_delete_cascade'
\set activity_selected 'activity_bulk_delete_selected'
\set activity_all 'activity_bulk_delete_all'
\set dependency_programme 'bulk-delete-dependency-itinerary'

CREATE TEMP TABLE delete_master_state_before AS
SELECT data,rev,updated_by FROM public.app_master_state WHERE id='shared';
CREATE TEMP TABLE delete_audit_before AS
SELECT count(*) AS audit_count,coalesce(max(audit_id),0) AS audit_id FROM public.costing_master_bulk_delete_audit;

BEGIN;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
INSERT INTO public.destination_cities(id,name) VALUES
  (:'city_id','Bulk Delete Test City'),
  (:'dep_city_id','Bulk Delete Dependency City');
INSERT INTO public.destination_tours(id,city_id,tour_code,title,description) VALUES
  (:'tour_selected',:'city_id','TST-BULKDEL-001','Selected Test Tour','Disposable'),
  (:'tour_all',:'city_id','TST-BULKDEL-002','Scoped All Test Tour','Disposable'),
  (:'tour_dependency',:'dep_city_id','TST-BULKDEL-003','Referenced Test Tour','Disposable'),
  (:'tour_cascade',:'dep_city_id','TST-BULKDEL-004','Tour with Linked Fee and Guide','Disposable');

INSERT INTO public.crm_routing_registry(
  programme_id,programme_code,programme_name,itinerary_id,nights,days,start_city,end_city,
  routing,overnight_cities,routing_fingerprint,active,created_by,updated_by
) VALUES (
  :'dependency_programme','BULK-DEL-DEP','Bulk Delete Dependency','it-bulk-delete-dependency',1,2,
  'Test Start','Test End',
  jsonb_build_array(jsonb_build_object('day',1,'tour_id',:'tour_dependency'),jsonb_build_object('day',2)),
  jsonb_build_array('Test Overnight'),repeat('d',64),true,:'super_admin',:'super_admin'
);

UPDATE public.app_master_state SET data=jsonb_set(data,'{destination_cities}',coalesce(data->'destination_cities','[]'::jsonb)||jsonb_build_array(
  jsonb_build_object('id',:'city_id','name','Bulk Delete Test City','created_at',clock_timestamp()::text),
  jsonb_build_object('id',:'dep_city_id','name','Bulk Delete Dependency City','created_at',clock_timestamp()::text)
),true) WHERE id='shared';
UPDATE public.app_master_state SET data=jsonb_set(data,'{destination_tours}',coalesce(data->'destination_tours','[]'::jsonb)||(
  SELECT jsonb_agg(to_jsonb(t)) FROM public.destination_tours t WHERE t.id=ANY(ARRAY[:'tour_selected',:'tour_all',:'tour_dependency',:'tour_cascade'])
),true) WHERE id='shared';
UPDATE public.app_master_state SET data=jsonb_set(data,'{entrance_sites}',coalesce(data->'entrance_sites','[]'::jsonb)||jsonb_build_array(
  jsonb_build_object('id',:'entrance_selected','city_id',:'city_id','site_name','Selected Test Tour','indian_rate',10,'foreigner_rate',20,'student_rate',5,'notes','','is_active',true,'created_at',clock_timestamp()::text,'tour_id',:'tour_selected'),
  jsonb_build_object('id',:'entrance_all','city_id',:'city_id','site_name','Scoped All Test Tour','indian_rate',11,'foreigner_rate',21,'student_rate',6,'notes','','is_active',true,'created_at',clock_timestamp()::text,'tour_id',:'tour_all'),
  jsonb_build_object('id',:'entrance_cascade','city_id',:'dep_city_id','site_name','Tour with Linked Fee and Guide','indian_rate',12,'foreigner_rate',22,'student_rate',7,'notes','','is_active',true,'created_at',clock_timestamp()::text,'tour_id',:'tour_cascade')
),true) WHERE id='shared';
UPDATE public.app_master_state SET data=jsonb_set(data,'{guides}',coalesce(data->'guides','[]'::jsonb)||jsonb_build_array(
  jsonb_build_object('id',:'guide_selected','name','Selected Guide Test','guide_type','English Guide - Local','destination','Bulk Delete Test City','city','Bulk Delete Test City','tour_program','Selected Test Tour','rate_per_day',100,'rate_1_to_5',100,'rate_6_to_14',120,'rate_15_plus',150,'description','','is_active',true,'created_at',clock_timestamp()::text,'tour_id',:'tour_selected','languages',jsonb_build_array('English'),'language_rates',jsonb_build_object('English',jsonb_build_object('rate_1_to_5',100,'rate_6_to_14',120,'rate_15_plus',150))),
  jsonb_build_object('id',:'guide_all','name','Scoped Guide Test','guide_type','English Guide - Local','destination','Bulk Delete Test City','city','Bulk Delete Test City','tour_program','Scoped All Test Tour','rate_per_day',100,'description','','is_active',true,'created_at',clock_timestamp()::text,'tour_id',:'tour_all','languages',jsonb_build_array('English'),'language_rates',jsonb_build_object('English',jsonb_build_object('rate_1_to_5',100,'rate_6_to_14',120,'rate_15_plus',150))),
  jsonb_build_object('id',:'guide_cascade','name','Cascade Guide Test','guide_type','English Guide - Local','destination','Bulk Delete Dependency City','city','Bulk Delete Dependency City','tour_program','Tour with Linked Fee and Guide','rate_per_day',100,'description','','is_active',true,'created_at',clock_timestamp()::text,'tour_id',:'tour_cascade','languages',jsonb_build_array('English'),'language_rates',jsonb_build_object('English',jsonb_build_object('rate_1_to_5',100,'rate_6_to_14',120,'rate_15_plus',150)))
),true) WHERE id='shared';
UPDATE public.app_master_state SET data=jsonb_set(data,'{activities}',coalesce(data->'activities','[]'::jsonb)||jsonb_build_array(
  jsonb_build_object('id',:'activity_selected','destination_id',:'city_id','activity_name','Selected Activity Test','description','','pricing_type','per_person','price',10,'indian_price',10,'foreign_price',20,'is_active',true,'unit_label','Per Person','created_at',clock_timestamp()::text),
  jsonb_build_object('id',:'activity_all','destination_id',:'city_id','activity_name','Scoped Activity Test','description','','pricing_type','per_person','price',11,'indian_price',11,'foreign_price',21,'is_active',true,'unit_label','Per Person','created_at',clock_timestamp()::text)
),true) WHERE id='shared';
UPDATE public.app_master_state SET data=jsonb_set(data,'{quotes}',coalesce(data->'quotes','[]'::jsonb)||jsonb_build_array(
  jsonb_build_object('id','quote-bulk-delete-test','tour_id',:'tour_dependency')
),true),rev=gen_random_uuid()::text,updated_by=:'super_admin',updated_at=clock_timestamp() WHERE id='shared';

-- Prepare the exact authoritative destination timestamps, as the frontend must do.
SELECT jsonb_object_agg(id,to_jsonb(updated_at)#>>'{}') AS selected_timestamps
FROM public.destination_tours WHERE id=:'tour_selected' \gset
SELECT jsonb_object_agg(id,to_jsonb(updated_at)#>>'{}') AS all_timestamps
FROM public.destination_tours WHERE id=:'tour_all' \gset
SELECT jsonb_object_agg(id,to_jsonb(updated_at)#>>'{}') AS dependency_timestamps
FROM public.destination_tours WHERE id=:'tour_dependency' \gset
SELECT jsonb_object_agg(id,to_jsonb(updated_at)#>>'{}') AS cascade_timestamps
FROM public.destination_tours WHERE id=:'tour_cascade' \gset
SELECT rev AS current_rev FROM public.app_master_state WHERE id='shared' \gset
SELECT set_config('bulk_delete_test.rev', :'current_rev', true);
SELECT set_config('bulk_delete_test.dependency_timestamps', :'dependency_timestamps', true);
SELECT set_config('bulk_delete_test.cascade_timestamps', :'cascade_timestamps', true);

SAVEPOINT anonymous_delete;
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_delete_costing_master_rows('activities',ARRAY['activity_bulk_delete_selected'],'dc_bulk_delete_test_city',false,current_setting('bulk_delete_test.rev'),NULL,'DELETE ACTIVITIES (1)');
    RAISE EXCEPTION 'anonymous delete unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK TO SAVEPOINT anonymous_delete;
\echo PASS: anonymous delete rejected

SAVEPOINT ordinary_delete;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'ordinary_user', true);
DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_delete_costing_master_rows('activities',ARRAY['activity_bulk_delete_selected'],'dc_bulk_delete_test_city',false,current_setting('bulk_delete_test.rev'),NULL,'DELETE ACTIVITIES (1)');
    RAISE EXCEPTION 'ordinary employee delete unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK TO SAVEPOINT ordinary_delete;
\echo PASS: ordinary employee delete rejected

SAVEPOINT disabled_admin_delete;
-- The test fixture has a unique-Super-Admin guard. Relax only its index inside
-- this disposable savepoint; rollback restores the index and protected row.
DROP INDEX public.crm_employees_one_super_admin;
INSERT INTO public.crm_employees(id,data)
SELECT 'employee_bulk_delete_disabled_admin', data || jsonb_build_object(
  'id','employee_bulk_delete_disabled_admin','name','Disposable Disabled Delete Admin',
  'auth_user_id',:'disabled_admin','employee_code','BULK-DELETE-DISABLED',
  'email','bulk-delete-disabled@invalid.local','auth_login_email','bulk-delete-disabled@invalid.local',
  'active',false,'account_status','Active','employee_status','Active'
)
FROM public.crm_employees WHERE data->>'auth_user_id'=:'super_admin';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'disabled_admin', true);
DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_delete_costing_master_rows('activities',ARRAY['activity_bulk_delete_selected'],'dc_bulk_delete_test_city',false,current_setting('bulk_delete_test.rev'),NULL,'DELETE ACTIVITIES (1)');
    RAISE EXCEPTION 'disabled Super Admin delete unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK TO SAVEPOINT disabled_admin_delete;
\echo PASS: disabled disposable Super Admin rejected; protected fixture and unique index restored

SAVEPOINT unlinked_delete;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_delete_costing_master_rows('activities',ARRAY['activity_bulk_delete_selected'],'dc_bulk_delete_test_city',false,current_setting('bulk_delete_test.rev'),NULL,'DELETE ACTIVITIES (1)');
    RAISE EXCEPTION 'unlinked delete unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK TO SAVEPOINT unlinked_delete;
\echo PASS: unlinked user delete rejected

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);

DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_delete_costing_master_rows('entrance_sites',ARRAY['dt_bulk_delete_selected'],'dc_bulk_delete_test_city',false,current_setting('bulk_delete_test.rev'),NULL,'DELETE ALL ENTRANCE FEES — Bulk Delete Test City');
    RAISE EXCEPTION 'wrong selected confirmation unexpectedly allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Typed confirmation did not match%' THEN RAISE; END IF;
  END;
END $$;
\echo PASS: mismatched typed confirmation rejected

SELECT (public.bulk_delete_costing_master_rows('entrance_sites',ARRAY[:'tour_selected'],:'city_id',false,:'current_rev',NULL,'DELETE ENTRANCE FEES (1)')->>'rev') AS rev_after_entrance \gset
SELECT set_config('bulk_delete_test.rev', :'rev_after_entrance', true);
\echo PASS: selected Entrance Fee deleted with backup

SELECT (public.bulk_delete_costing_master_rows('guides',ARRAY[:'tour_selected'],:'city_id',false,:'rev_after_entrance',NULL,'DELETE GUIDES (1)')->>'rev') AS rev_after_guide \gset
SELECT set_config('bulk_delete_test.rev', :'rev_after_guide', true);
\echo PASS: selected Guide deleted with backup

SELECT (public.bulk_delete_costing_master_rows('activities',ARRAY[:'activity_selected'],:'city_id',false,:'rev_after_guide',NULL,'DELETE ACTIVITIES (1)')->>'rev') AS rev_after_activity \gset
SELECT set_config('bulk_delete_test.rev', :'rev_after_activity', true);
\echo PASS: selected Activity deleted with backup

SELECT (public.bulk_delete_costing_master_rows('destination_tours',ARRAY[:'tour_selected'],:'city_id',false,:'rev_after_activity',:'selected_timestamps'::jsonb,'DELETE TOURS (1)')->>'rev') AS rev_after_tour \gset
SELECT set_config('bulk_delete_test.rev', :'rev_after_tour', true);
\echo PASS: selected Tour deleted, dependent module rows backed up, Tour Code and ID in audit

DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_delete_costing_master_rows('destination_tours',ARRAY['dt_bulk_delete_dependency'],'dc_bulk_delete_dependency_city',false,current_setting('bulk_delete_test.rev'),current_setting('bulk_delete_test.dependency_timestamps')::jsonb,'DELETE TOURS (1)');
    RAISE EXCEPTION 'itinerary-referenced Tour unexpectedly deleted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Deletion blocked by % persistent quotation, routing, or Portal dependency%' THEN RAISE; END IF;
  END;
END $$;
\echo PASS: routing/itinerary dependency blocks Tour deletion

SELECT (public.bulk_delete_costing_master_rows('destination_tours',ARRAY[:'tour_cascade'],:'dep_city_id',false,:'rev_after_tour',:'cascade_timestamps'::jsonb,'DELETE TOURS (1)')->>'rev') AS rev_after_cascade \gset
SELECT set_config('bulk_delete_test.rev', :'rev_after_cascade', true);
\echo PASS: Tour deletion backs up and removes linked Entrance and Guide rows atomically

DO $$
BEGIN
  BEGIN
    PERFORM public.bulk_delete_costing_master_rows('activities',ARRAY[]::text[],'dc_bulk_delete_test_city',true,current_setting('bulk_delete_test.rev'),NULL,'DELETE ALL ACTIVITIES — wrong scope');
    RAISE EXCEPTION 'wrong Delete All scope confirmation unexpectedly allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Typed confirmation did not match%' THEN RAISE; END IF;
  END;
END $$;
\echo PASS: wrong Delete All module/destination confirmation rejected

SELECT (public.bulk_delete_costing_master_rows('activities',ARRAY[]::text[],:'city_id',true,:'rev_after_cascade',NULL,'DELETE ALL ACTIVITIES — Bulk Delete Test City')->>'rev') AS rev_after_all_activities \gset
SELECT set_config('bulk_delete_test.rev', :'rev_after_all_activities', true);
\echo PASS: scoped Delete All Activities with typed destination confirmation

SELECT (public.bulk_delete_costing_master_rows('entrance_sites',ARRAY[]::text[],:'city_id',true,:'rev_after_all_activities',NULL,'DELETE ALL ENTRANCE FEES — Bulk Delete Test City')->>'rev') AS rev_after_all_entrances \gset
SELECT set_config('bulk_delete_test.rev', :'rev_after_all_entrances', true);
\echo PASS: scoped Delete All Entrance Fees

SELECT (public.bulk_delete_costing_master_rows('guides',ARRAY[]::text[],:'city_id',true,:'rev_after_all_entrances',NULL,'DELETE ALL GUIDES — Bulk Delete Test City')->>'rev') AS rev_after_all_guides \gset
SELECT set_config('bulk_delete_test.rev', :'rev_after_all_guides', true);
\echo PASS: scoped Delete All Guides

RESET ROLE;
SELECT jsonb_object_agg(id,to_jsonb(updated_at)#>>'{}') AS remaining_timestamps
FROM public.destination_tours WHERE city_id=:'city_id' \gset
SELECT rev AS rev_before_all_tours FROM public.app_master_state WHERE id='shared' \gset
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
SELECT (public.bulk_delete_costing_master_rows('destination_tours',ARRAY[]::text[],:'city_id',true,:'rev_before_all_tours',:'remaining_timestamps'::jsonb,'DELETE ALL TOURS — Bulk Delete Test City')->>'rev') AS rev_after_all_tours \gset
\echo PASS: scoped Delete All Tours with database timestamps and retained backup

RESET ROLE;
DO $$
DECLARE audit_start integer; audit_end integer;
BEGIN
  SELECT audit_count INTO audit_start FROM delete_audit_before;
  SELECT count(*) INTO audit_end FROM public.costing_master_bulk_delete_audit;
  IF audit_end-audit_start<>9 THEN RAISE EXCEPTION 'expected nine successful backup audit rows, got %',audit_end-audit_start; END IF;
  IF EXISTS (SELECT 1 FROM public.costing_master_bulk_delete_audit a,delete_audit_before b
    WHERE a.audit_id>b.audit_id
      AND a.actor_id IS DISTINCT FROM '9545b143-440b-49bd-b208-e8040f6d249e'::uuid) THEN
    RAISE EXCEPTION 'delete audit actor mismatch';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.costing_master_bulk_delete_audit WHERE collection='destination_tours' AND deleted_ids @> ARRAY['dt_bulk_delete_selected'] AND before_rows->'destination_tours' IS NOT NULL) THEN
    RAISE EXCEPTION 'Tour deletion backup omitted the original destination records';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.costing_master_bulk_delete_audit WHERE collection='destination_tours' AND deleted_ids @> ARRAY['dt_bulk_delete_cascade']
    AND jsonb_array_length(before_rows->'entrance_sites')=1 AND jsonb_array_length(before_rows->'guides')=1) THEN
    RAISE EXCEPTION 'Tour deletion backup omitted linked entrance or guide rows';
  END IF;
END $$;
\echo PASS: successful deletes have Super Admin audit backups

ROLLBACK;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.destination_tours WHERE id IN ('dt_bulk_delete_selected','dt_bulk_delete_all','dt_bulk_delete_dependency','dt_bulk_delete_cascade')) THEN
    RAISE EXCEPTION 'rollback did not restore destination tour rows';
  END IF;
  IF EXISTS (SELECT 1 FROM public.destination_cities WHERE id IN ('dc_bulk_delete_test_city','dc_bulk_delete_dependency_city')) THEN
    RAISE EXCEPTION 'rollback did not restore city fixture';
  END IF;
  IF (SELECT count(*) FROM public.costing_master_bulk_delete_audit)<>(SELECT audit_count FROM delete_audit_before) THEN
    RAISE EXCEPTION 'rollback did not restore delete audit table';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_master_state s CROSS JOIN delete_master_state_before b
    WHERE s.id='shared' AND (s.data IS DISTINCT FROM b.data OR s.rev IS DISTINCT FROM b.rev OR s.updated_by IS DISTINCT FROM b.updated_by)) THEN
    RAISE EXCEPTION 'rollback did not restore shared master state';
  END IF;
END $$;
\echo PASS: all isolated delete tests rolled back and test records/audits restored
