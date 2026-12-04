\set ON_ERROR_STOP on
\set super_admin '9545b143-440b-49bd-b208-e8040f6d249e'

-- Success path: only a synthetic, empty city is removed. Roll back afterwards.
BEGIN;
CREATE TEMP TABLE protected_baseline AS
SELECT data->'cities' cities, data->'hotels' hotels, data->'room_categories' room_categories,
       data->'rate_plans' rate_plans, data->'brochure_hotel_rates' brochure_hotel_rates
FROM public.app_master_state WHERE id='shared';
INSERT INTO public.destination_cities(id,name) VALUES ('dc_cleanup_synthetic','Synthetic cleanup city');
UPDATE public.app_master_state
SET data=jsonb_set(data,'{destination_cities}',coalesce(data->'destination_cities','[]'::jsonb)||jsonb_build_array(jsonb_build_object('id','dc_cleanup_synthetic','name','Synthetic cleanup city')),true),
    rev=pg_catalog.gen_random_uuid()::text
WHERE id='shared';
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
SELECT public.cleanup_destination_cities(
  ARRAY['dc_cleanup_synthetic'],
  (SELECT rev FROM public.app_master_state WHERE id='shared'),
  'CLEAN UP DESTINATION CITIES (1)'
) AS cleanup_result;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.destination_cities WHERE id='dc_cleanup_synthetic') THEN RAISE EXCEPTION 'synthetic city remained'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements((SELECT data->'destination_cities' FROM public.app_master_state WHERE id='shared')) c WHERE c->>'id'='dc_cleanup_synthetic') THEN RAISE EXCEPTION 'synthetic city remained in master mirror'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.destination_city_cleanup_audit WHERE city_ids=ARRAY['dc_cleanup_synthetic']) THEN RAISE EXCEPTION 'audit row missing'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_master_state s, protected_baseline b WHERE s.id='shared' AND (s.data->'cities',s.data->'hotels',s.data->'room_categories',s.data->'rate_plans',s.data->'brochure_hotel_rates') IS DISTINCT FROM (b.cities,b.hotels,b.room_categories,b.rate_plans,b.brochure_hotel_rates)) THEN RAISE EXCEPTION 'protected Hotel master arrays changed'; END IF;
END $$;
ROLLBACK;

-- Protection path: a synthetic Hotel reference must reject cleanup and retain both city copies.
BEGIN;
INSERT INTO public.destination_cities(id,name) VALUES ('dc_cleanup_hotel_blocked','Synthetic blocked city');
UPDATE public.app_master_state
SET data=jsonb_set(
      jsonb_set(data,'{destination_cities}',coalesce(data->'destination_cities','[]'::jsonb)||jsonb_build_array(jsonb_build_object('id','dc_cleanup_hotel_blocked','name','Synthetic blocked city')),true),
      '{hotels}',coalesce(data->'hotels','[]'::jsonb)||jsonb_build_array(jsonb_build_object('id','hotel_cleanup_guard','city_id','dc_cleanup_hotel_blocked')),true),
    rev=pg_catalog.gen_random_uuid()::text
WHERE id='shared';
SELECT set_config('request.jwt.claim.sub', :'super_admin', true);
DO $$
DECLARE expected_rev text;
BEGIN
  SELECT rev INTO expected_rev FROM public.app_master_state WHERE id='shared';
  BEGIN
    PERFORM public.cleanup_destination_cities(ARRAY['dc_cleanup_hotel_blocked'],expected_rev,'CLEAN UP DESTINATION CITIES (1)');
    RAISE EXCEPTION 'Hotel-protected cleanup unexpectedly succeeded';
  EXCEPTION WHEN others THEN
    IF SQLERRM NOT LIKE 'City cleanup blocked: a Hotel%' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.destination_cities WHERE id='dc_cleanup_hotel_blocked') THEN RAISE EXCEPTION 'blocked city was deleted'; END IF;
END $$;
ROLLBACK;
