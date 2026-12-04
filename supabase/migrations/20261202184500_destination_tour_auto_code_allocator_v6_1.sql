-- CRM Tour Code allocator v6.1: audited, transaction-safe, never reuse a generated code.
-- Creates no Tour during installation. Existing codes/links are immutable.
DO $prereq$
BEGIN
  IF to_regclass('public.destination_tours') IS NULL
     OR to_regclass('public.destination_cities') IS NULL
     OR to_regclass('public.app_master_state') IS NULL
     OR to_regprocedure('public.is_linked_super_admin()') IS NULL THEN
    RAISE EXCEPTION 'CRM Tour Code allocator prerequisites missing';
  END IF;
END $prereq$;

CREATE TABLE IF NOT EXISTS public.destination_tour_auto_code_counters_v6 (
  city_id text PRIMARY KEY, -- preserve issued codes even if a City is physically removed later
  city_prefix text NOT NULL UNIQUE CHECK (city_prefix ~ '^[A-Z0-9]{3}$'),
  last_serial bigint NOT NULL DEFAULT 0 CHECK (last_serial >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.destination_tour_auto_code_counters_v6 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.destination_tour_auto_code_counters_v6 FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.destination_tour_auto_code_ledger_v6 (
  code text PRIMARY KEY CHECK (code ~ '^MP-[A-Z0-9]{3}-[0-9]{3,}$'),
  city_id text NOT NULL,
  tour_id text NOT NULL UNIQUE,
  actor_id uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.destination_tour_auto_code_ledger_v6 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.destination_tour_auto_code_ledger_v6 FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.destination_tour_auto_code_ledger_v6 TO authenticated;
DROP POLICY IF EXISTS destination_tour_auto_code_ledger_v6_read ON public.destination_tour_auto_code_ledger_v6;
CREATE POLICY destination_tour_auto_code_ledger_v6_read ON public.destination_tour_auto_code_ledger_v6
  FOR SELECT TO authenticated USING (public.is_linked_super_admin());

CREATE OR REPLACE FUNCTION public.create_destination_tour_with_generated_code_v6(
  p_city_id text,
  p_title text,
  p_description text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $allocator_v6$
DECLARE
  v_actor uuid := auth.uid();
  v_city_name text;
  v_prefix text;
  v_serial bigint;
  v_highest bigint;
  v_code text;
  v_tour_id text;
  v_conflict boolean;
  v_attempts integer := 0;
BEGIN
  IF v_actor IS NULL OR NOT public.is_linked_super_admin() THEN
    RAISE EXCEPTION 'Only a linked Super Admin may generate Tour Codes' USING ERRCODE = '42501';
  END IF;
  IF p_city_id IS NULL OR btrim(p_city_id) = ''
     OR p_title IS NULL OR btrim(p_title) = '' OR length(btrim(p_title)) > 500 THEN
    RAISE EXCEPTION 'Valid destination city and Tour Title are required';
  END IF;
  IF p_description IS NOT NULL AND length(p_description) > 10000 THEN
    RAISE EXCEPTION 'Tour description is too long';
  END IF;

  -- One allocator transaction at a time per City, across all CRM browsers.
  PERFORM pg_advisory_xact_lock(hashtext('MP_TOUR_V6'), hashtext(p_city_id));
  SELECT c.name INTO v_city_name
  FROM public.destination_cities c WHERE c.id = p_city_id FOR SHARE;
  IF v_city_name IS NULL THEN RAISE EXCEPTION 'Destination City does not exist'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.app_master_state m,
      LATERAL jsonb_array_elements(coalesce(m.data->'destination_cities', '[]'::jsonb)) dc
    WHERE m.id='shared' AND dc->>'id' = p_city_id
      AND nullif(dc->>'retired_at', '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Destination City is not active in CRM; restore it first';
  END IF;

  -- City prefix is created ONCE per City ID; renames do not change earlier prefixes.
  SELECT a.city_prefix INTO v_prefix
  FROM public.destination_tour_auto_code_counters_v6 a WHERE a.city_id=p_city_id;
  IF v_prefix IS NULL THEN
    v_prefix := CASE lower(btrim(v_city_name))
      WHEN 'bhopal' THEN 'BPL'
      WHEN 'indore' THEN 'IDR'
      WHEN 'gwalior' THEN 'GWL'
      WHEN 'jabalpur' THEN 'JBP'
      WHEN 'ujjain' THEN 'UJN'
      WHEN 'khajuraho' THEN 'KHJ'
      WHEN 'orchha' THEN 'ORC'
      WHEN 'mandav' THEN 'MDU'
      WHEN 'mandu' THEN 'MDU'
      WHEN 'mandu (mandav)' THEN 'MDU'
      WHEN 'chanderi' THEN 'CHD'
      WHEN 'burhanpur' THEN 'BRP'
      WHEN 'maheshwar' THEN 'MHW'
      WHEN 'omkareshwar' THEN 'OMK'
      WHEN 'amarkantak' THEN 'AMK'
      WHEN 'chitrakoot' THEN 'CHK'
      WHEN 'bandhavgarh' THEN 'BDG'
      WHEN 'pench' THEN 'PCH'
      WHEN 'panna' THEN 'PNA'
      WHEN 'satpura national park (madai)' THEN 'MDA'
      WHEN 'satpura national park (bori)' THEN 'BRI'
      WHEN 'kuno national park' THEN 'KNO'
      WHEN 'sanjay dubri' THEN 'SDU'
      WHEN 'pachmarhi' THEN 'PCM'
      WHEN 'tawa reservoir' THEN 'TWA'
      WHEN 'shivpuri' THEN 'SVP'
      WHEN 'jhansi' THEN 'JHS'
      ELSE upper(left(regexp_replace(v_city_name, '[^A-Za-z0-9]', '', 'g'),3))
    END;
    IF length(v_prefix) <> 3 THEN
      RAISE EXCEPTION 'City needs a unique three-letter Tour Code prefix';
    END IF;
    IF EXISTS (SELECT 1 FROM public.destination_tour_auto_code_counters_v6 a
               WHERE a.city_prefix=v_prefix AND a.city_id <> p_city_id)
       OR EXISTS (SELECT 1 FROM public.destination_tours t
                  WHERE t.city_id <> p_city_id AND upper(t.tour_code) ~
                    ('^MP-' || v_prefix || '-[0-9]{3,}$')) THEN
      RAISE EXCEPTION 'Tour Code prefix % already belongs to another City. Assign a unique City prefix before continuing', v_prefix;
    END IF;
    INSERT INTO public.destination_tour_auto_code_counters_v6(city_id, city_prefix)
      VALUES(p_city_id,v_prefix);
  END IF;

  SELECT a.last_serial INTO v_serial FROM public.destination_tour_auto_code_counters_v6 a
    WHERE a.city_id=p_city_id FOR UPDATE;
  SELECT coalesce(max(split_part(upper(t.tour_code),'-',3)::bigint),0)
    INTO v_highest FROM public.destination_tours t
    WHERE upper(t.tour_code) ~ ('^MP-' || v_prefix || '-[0-9]{3,16}$');
  v_serial := greatest(v_serial, v_highest);
  SELECT coalesce(max(split_part(upper(l.code),'-',3)::bigint),0)
    INTO v_highest FROM public.destination_tour_auto_code_ledger_v6 l
    WHERE upper(l.code) ~ ('^MP-' || v_prefix || '-[0-9]{3,16}$');
  v_serial := greatest(v_serial, v_highest);

  -- Old aliases / code audits may hold reserved values that no longer appear in active Tours.
  IF to_regclass('public.destination_tour_code_aliases') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(max(split_part(upper(k.value),''-'',3)::bigint),0) '
      || 'FROM public.destination_tour_code_aliases a, LATERAL jsonb_each_text(to_jsonb(a)) k '
      || 'WHERE upper(k.value) ~ $1'
      INTO v_highest USING ('^MP-' || v_prefix || '-[0-9]{3,16}$');
    v_serial := greatest(v_serial, v_highest);
  END IF;
  IF to_regclass('public.destination_tour_code_audit') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(max(split_part(upper(k.value),''-'',3)::bigint),0) '
      || 'FROM public.destination_tour_code_audit a, LATERAL jsonb_each_text(to_jsonb(a)) k '
      || 'WHERE upper(k.value) ~ $1'
      INTO v_highest USING ('^MP-' || v_prefix || '-[0-9]{3,16}$');
    v_serial := greatest(v_serial, v_highest);
  END IF;

  LOOP
    v_attempts := v_attempts + 1;
    IF v_attempts > 1000 OR v_serial >= 999999999999999 THEN
      RAISE EXCEPTION 'Tour Code sequence exhausted or inconsistent; no Tour created';
    END IF;
    v_serial := v_serial + 1;
    v_code := 'MP-' || v_prefix || '-' || lpad(v_serial::text,3,'0');
    v_conflict := EXISTS (SELECT 1 FROM public.destination_tours t
                          WHERE upper(t.tour_code)=v_code)
      OR EXISTS (SELECT 1 FROM public.destination_tour_auto_code_ledger_v6 l
                 WHERE upper(l.code)=v_code);
    IF NOT v_conflict AND to_regclass('public.destination_tour_code_aliases') IS NOT NULL THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.destination_tour_code_aliases a '
        || 'WHERE to_jsonb(a)::text ILIKE $1)'
        INTO v_conflict USING ('%' || v_code || '%');
    END IF;
    IF NOT v_conflict AND to_regclass('public.destination_tour_code_audit') IS NOT NULL THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.destination_tour_code_audit a '
        || 'WHERE to_jsonb(a)::text ILIKE $1)'
        INTO v_conflict USING ('%' || v_code || '%');
    END IF;
    EXIT WHEN NOT v_conflict;
  END LOOP;

  v_tour_id := 'dt_' || gen_random_uuid()::text;
  INSERT INTO public.destination_tours (id,city_id,tour_code,title,description)
    VALUES (v_tour_id,p_city_id,v_code,btrim(p_title),nullif(btrim(p_description),''));
  INSERT INTO public.destination_tour_auto_code_ledger_v6(code,city_id,tour_id,actor_id)
    VALUES(v_code,p_city_id,v_tour_id,v_actor);
  UPDATE public.destination_tour_auto_code_counters_v6
    SET last_serial=v_serial,updated_at=clock_timestamp() WHERE city_id=p_city_id;
  RETURN jsonb_build_object('id',v_tour_id,'tour_code',v_code);
END;
$allocator_v6$;
COMMENT ON FUNCTION public.create_destination_tour_with_generated_code_v6(text,text,text)
  IS 'CRM_TOUR_CODE_ALLOCATOR_V6_1: audited per-city MP-XXX-001 generation; no reuse of issued codes';
REVOKE ALL ON FUNCTION public.create_destination_tour_with_generated_code_v6(text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_destination_tour_with_generated_code_v6(text,text,text) TO authenticated;
DO $owner$
DECLARE owner_name name;
BEGIN
 SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class
   WHERE oid='public.destination_tours'::regclass;
 IF owner_name IS NULL THEN RAISE EXCEPTION 'Cannot verify existing Tour owner'; END IF;
 EXECUTE format('ALTER TABLE public.destination_tour_auto_code_counters_v6 OWNER TO %I',owner_name);
 EXECUTE format('ALTER TABLE public.destination_tour_auto_code_ledger_v6 OWNER TO %I',owner_name);
 EXECUTE format('ALTER FUNCTION public.create_destination_tour_with_generated_code_v6(text,text,text) OWNER TO %I',owner_name);
END $owner$;