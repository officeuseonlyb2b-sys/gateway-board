-- Trusted, atomic bulk edits for JSON-backed costing masters.
-- Prepared for isolated verification only; do not apply to a live database here.
BEGIN;

CREATE TABLE IF NOT EXISTS public.costing_master_bulk_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  collection text NOT NULL CHECK (collection IN ('entrance_sites', 'guides', 'activities')),
  actor_id uuid NOT NULL,
  selected_ids text[] NOT NULL,
  changed_fields jsonb NOT NULL,
  before_rows jsonb NOT NULL,
  after_rows jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.costing_master_bulk_audit ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.costing_master_bulk_audit TO authenticated;
GRANT ALL ON public.costing_master_bulk_audit TO service_role;
DROP POLICY IF EXISTS costing_master_bulk_audit_super_admin_read ON public.costing_master_bulk_audit;
CREATE POLICY costing_master_bulk_audit_super_admin_read
  ON public.costing_master_bulk_audit FOR SELECT TO authenticated
  USING (public.is_linked_super_admin());
REVOKE INSERT, UPDATE, DELETE ON public.costing_master_bulk_audit FROM authenticated;

CREATE OR REPLACE FUNCTION public.apply_costing_master_bulk_patch(
  p_collection text, p_row jsonb, p_patch jsonb
) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE result jsonb; language_name text; rate_patch jsonb; language_rates jsonb; languages jsonb;
BEGIN
  IF p_collection <> 'guides' THEN RETURN p_row || p_patch; END IF;

  result := p_row || (p_patch - 'language' - 'rate_1_to_5' - 'rate_6_to_14' - 'rate_15_plus');
  IF p_patch ? 'rate_1_to_5' OR p_patch ? 'rate_6_to_14' OR p_patch ? 'rate_15_plus' THEN
    language_name := p_patch->>'language';
    rate_patch := coalesce(p_row->'language_rates'->language_name, '{}'::jsonb);
    IF p_patch ? 'rate_1_to_5' THEN rate_patch := rate_patch || jsonb_build_object('rate_1_to_5', p_patch->'rate_1_to_5'); END IF;
    IF p_patch ? 'rate_6_to_14' THEN rate_patch := rate_patch || jsonb_build_object('rate_6_to_14', p_patch->'rate_6_to_14'); END IF;
    IF p_patch ? 'rate_15_plus' THEN rate_patch := rate_patch || jsonb_build_object('rate_15_plus', p_patch->'rate_15_plus'); END IF;
    language_rates := coalesce(p_row->'language_rates', '{}'::jsonb) || jsonb_build_object(language_name, rate_patch);
    result := jsonb_set(result, '{language_rates}', language_rates, true);
    languages := coalesce(p_row->'languages', '[]'::jsonb);
    IF NOT languages @> jsonb_build_array(language_name) THEN
      result := jsonb_set(result, '{languages}', languages || jsonb_build_array(language_name), true);
    END IF;
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.apply_costing_master_bulk_patch(text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.apply_costing_master_bulk_patch(text,jsonb,jsonb) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.bulk_edit_costing_master_rows(
  p_collection text,
  p_ids text[],
  p_patch jsonb,
  p_expected_rev text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  allowed_keys text[];
  ids text[];
  target_id text;
  item jsonb;
  updated_item jsonb;
  tour jsonb;
  city jsonb;
  old_row jsonb;
  next_array jsonb := '[]'::jsonb;
  changed_rows jsonb := '[]'::jsonb;
  before_rows jsonb;
  original_data jsonb;
  next_data jsonb;
  current_rev text;
  next_rev text;
  row_id text;
  row_ref text;
  field_name text;
  numeric_fields text[] := ARRAY[]::text[];
  rate_fields text[] := ARRAY[]::text[];
  has_price_change boolean := false;
  updated_count integer := 0;
BEGIN
  IF NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Only an active linked Super Admin may bulk edit costing masters' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_collection NOT IN ('entrance_sites','guides','activities') THEN
    RAISE EXCEPTION 'Unsupported costing master collection';
  END IF;
  IF cardinality(p_ids) IS NULL OR cardinality(p_ids)<1 OR cardinality(p_ids)>200 THEN
    RAISE EXCEPTION 'Select between 1 and 200 records';
  END IF;
  SELECT array_agg(DISTINCT btrim(value) ORDER BY btrim(value)) INTO ids FROM unnest(p_ids) AS input(value);
  IF cardinality(ids) IS NULL OR cardinality(ids)<1 OR EXISTS (SELECT 1 FROM unnest(ids) value WHERE value='') THEN
    RAISE EXCEPTION 'Select between 1 and 200 valid records';
  END IF;
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch='{}'::jsonb THEN
    RAISE EXCEPTION 'Select at least one editable field';
  END IF;

  IF p_collection='entrance_sites' THEN
    allowed_keys := ARRAY['indian_rate','foreigner_rate','student_rate','notes','is_active'];
    numeric_fields := ARRAY['indian_rate','foreigner_rate','student_rate'];
    row_ref := 'tour_id';
  ELSIF p_collection='guides' THEN
    allowed_keys := ARRAY['is_active','description','language','rate_1_to_5','rate_6_to_14','rate_15_plus'];
    rate_fields := ARRAY['rate_1_to_5','rate_6_to_14','rate_15_plus'];
    row_ref := 'tour_id';
  ELSE
    allowed_keys := ARRAY['activity_name','description','is_active','price','indian_price','foreign_price','student_price'];
    numeric_fields := ARRAY['price','indian_price','foreign_price','student_price'];
    row_ref := 'id';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_patch) AS key WHERE NOT key=ANY(allowed_keys)) THEN
    RAISE EXCEPTION 'Bulk patch contains a field that is not editable for this collection';
  END IF;

  IF p_patch ? 'is_active' AND jsonb_typeof(p_patch->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'is_active must be a boolean';
  END IF;
  FOREACH field_name IN ARRAY ARRAY['notes','description','activity_name'] LOOP
    IF p_patch ? field_name AND jsonb_typeof(p_patch->field_name) IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION '% must be text', field_name;
    END IF;
  END LOOP;
  IF p_patch ? 'activity_name' AND btrim(p_patch->>'activity_name')='' THEN
    RAISE EXCEPTION 'Activity Name cannot be blank';
  END IF;
  FOREACH field_name IN ARRAY numeric_fields LOOP
    IF p_patch ? field_name THEN
      IF jsonb_typeof(p_patch->field_name) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION '% must be a number', field_name; END IF;
      IF (p_patch->>field_name)::numeric < 0 THEN RAISE EXCEPTION '% cannot be negative', field_name; END IF;
    END IF;
  END LOOP;
  IF p_collection='guides' AND (p_patch ?| rate_fields) THEN
    IF p_patch->>'language' NOT IN ('Hindi','English','French','German','Spanish','Japanese','Italian','Russian','Portuguese','Language') THEN
      RAISE EXCEPTION 'Select a supported Guide language when changing rates';
    END IF;
    FOREACH field_name IN ARRAY rate_fields LOOP
      IF p_patch ? field_name THEN
        IF jsonb_typeof(p_patch->field_name) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION '% must be a number', field_name; END IF;
        IF (p_patch->>field_name)::numeric < 0 THEN RAISE EXCEPTION '% cannot be negative', field_name; END IF;
      END IF;
    END LOOP;
  ELSIF p_collection='guides' AND p_patch ? 'language' THEN
    RAISE EXCEPTION 'Guide language is only valid when changing a rate';
  END IF;

  SELECT data, rev INTO original_data, current_rev
  FROM public.app_master_state WHERE id='shared' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shared costing master record is not initialized'; END IF;
  IF p_expected_rev IS NULL OR current_rev IS DISTINCT FROM p_expected_rev THEN
    RAISE EXCEPTION 'Shared costing master changed since preview; refresh and retry';
  END IF;
  IF jsonb_typeof(original_data->p_collection) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Shared costing master collection is missing or invalid';
  END IF;

  IF p_collection IN ('entrance_sites','guides') THEN
    IF (SELECT count(*) FROM jsonb_array_elements(coalesce(original_data->'destination_tours','[]'::jsonb)) t WHERE t->>'id'=ANY(ids)) <> cardinality(ids) THEN
      RAISE EXCEPTION 'One or more selected tours no longer exist';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(original_data->p_collection) rows
      WHERE rows->>'tour_id'=ANY(ids)
      GROUP BY rows->>'tour_id' HAVING count(*)>1
    ) THEN RAISE EXCEPTION 'Selected tour has duplicate costing master rows; reconcile before bulk editing'; END IF;
  ELSE
    IF (SELECT count(*) FROM jsonb_array_elements(original_data->'activities') a WHERE a->>'id'=ANY(ids)) <> cardinality(ids) THEN
      RAISE EXCEPTION 'One or more selected activities no longer exist';
    END IF;
    has_price_change := p_patch ?| numeric_fields;
    IF has_price_change AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(original_data->'activities') a
      WHERE a->>'id'=ANY(ids) AND jsonb_typeof(a->'pricing_slabs')='array'
        AND jsonb_array_length(a->'pricing_slabs')>0
    ) THEN
      RAISE EXCEPTION 'Flat price bulk edits are not allowed when a selected activity uses pricing slabs';
    END IF;
  END IF;

  SELECT coalesce(jsonb_agg(row_value), '[]'::jsonb) INTO before_rows
  FROM jsonb_array_elements(original_data->p_collection) row_value
  WHERE row_value->>row_ref=ANY(ids);

  FOR item IN SELECT value FROM jsonb_array_elements(original_data->p_collection) value LOOP
    row_id := item->>row_ref;
    IF row_id=ANY(ids) THEN
      updated_item := public.apply_costing_master_bulk_patch(p_collection,item,p_patch);
      next_array := next_array || jsonb_build_array(updated_item);
      changed_rows := changed_rows || jsonb_build_array(updated_item);
      updated_count := updated_count+1;
    ELSE
      next_array := next_array || jsonb_build_array(item);
    END IF;
  END LOOP;

  IF p_collection IN ('entrance_sites','guides') THEN
    FOREACH target_id IN ARRAY ids LOOP
      IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(original_data->p_collection) existing
        WHERE existing->>'tour_id'=target_id
      ) THEN
        SELECT value INTO tour FROM jsonb_array_elements(original_data->'destination_tours') value WHERE value->>'id'=target_id;
        SELECT value INTO city FROM jsonb_array_elements(original_data->'destination_cities') value WHERE value->>'id'=tour->>'city_id';
        IF p_collection='entrance_sites' THEN
          old_row := jsonb_build_object(
            'id','entrance_'||gen_random_uuid()::text,'city_id',tour->>'city_id',
            'site_name',tour->>'title','indian_rate',0,'foreigner_rate',0,'student_rate',0,
            'notes','','is_active',true,'created_at',clock_timestamp(),'tour_id',target_id
          );
        ELSE
          old_row := jsonb_build_object(
            'id','guide_'||gen_random_uuid()::text,'name',coalesce(city->>'name','')||' — '||(tour->>'title'),
            'guide_type','English Guide - Local','destination',coalesce(city->>'name',''),
            'city',coalesce(city->>'name',''),'tour_program',tour->>'title','rate_per_day',0,
            'description','','is_active',true,'created_at',clock_timestamp(),'tour_id',target_id,
            'languages',jsonb_build_array('English'),'language_rates',jsonb_build_object()
          );
        END IF;
        updated_item := public.apply_costing_master_bulk_patch(p_collection,old_row,p_patch);
        next_array := next_array || jsonb_build_array(updated_item);
        changed_rows := changed_rows || jsonb_build_array(updated_item);
        updated_count := updated_count+1;
      END IF;
    END LOOP;
  END IF;

  IF updated_count<>cardinality(ids) THEN
    RAISE EXCEPTION 'Bulk edit did not resolve exactly one row per selected record';
  END IF;
  next_data := jsonb_set(original_data, ARRAY[p_collection], next_array, true);
  next_rev := gen_random_uuid()::text;
  UPDATE public.app_master_state
  SET data=next_data, rev=next_rev, updated_by=auth.uid(), updated_at=clock_timestamp()
  WHERE id='shared';

  INSERT INTO public.costing_master_bulk_audit(collection,actor_id,selected_ids,changed_fields,before_rows,after_rows)
  VALUES (p_collection,auth.uid(),ids,p_patch,before_rows,changed_rows);

  RETURN jsonb_build_object(
    'collection',p_collection,'updated_count',updated_count,'updated_rows',changed_rows,
    'rev',next_rev,'data',next_data
  );
END $$;
REVOKE ALL ON FUNCTION public.bulk_edit_costing_master_rows(text,text[],jsonb,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_edit_costing_master_rows(text,text[],jsonb,text) TO authenticated;
DO $$
DECLARE state_owner name;
BEGIN
  SELECT owner_role.rolname INTO state_owner
  FROM pg_class state_table
  JOIN pg_namespace state_schema ON state_schema.oid=state_table.relnamespace
  JOIN pg_roles owner_role ON owner_role.oid=state_table.relowner
  WHERE state_schema.nspname='public' AND state_table.relname='app_master_state';
  IF state_owner IS NULL THEN RAISE EXCEPTION 'Cannot determine app_master_state owner'; END IF;
  EXECUTE format('ALTER FUNCTION public.apply_costing_master_bulk_patch(text,jsonb,jsonb) OWNER TO %I', state_owner);
  EXECUTE format('ALTER FUNCTION public.bulk_edit_costing_master_rows(text,text[],jsonb,text) OWNER TO %I', state_owner);
END $$;

COMMIT;
