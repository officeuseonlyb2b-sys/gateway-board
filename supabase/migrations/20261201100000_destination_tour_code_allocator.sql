-- PREPARED ONLY: apply after review in isolated staging. Never generate codes
-- in the browser: this mapping/counter is the concurrency-safe authority.
BEGIN;
CREATE TABLE public.destination_tour_code_mappings (
  city_id text PRIMARY KEY REFERENCES public.destination_cities(id) ON DELETE RESTRICT,
  state_code text NOT NULL CHECK (state_code ~ '^[A-Z0-9]{2,8}$'),
  destination_short_code text NOT NULL CHECK (destination_short_code ~ '^[A-Z0-9]{2,12}$'),
  next_number bigint NOT NULL DEFAULT 1 CHECK (next_number > 0),
  UNIQUE (state_code, destination_short_code)
);
ALTER TABLE public.destination_tour_code_mappings ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.destination_tour_code_mappings TO authenticated;
GRANT ALL ON public.destination_tour_code_mappings TO service_role;
CREATE POLICY destination_tour_code_mapping_read ON public.destination_tour_code_mappings
  FOR SELECT TO authenticated USING (public.is_linked_costing_master_reader());
CREATE POLICY destination_tour_code_mapping_manage ON public.destination_tour_code_mappings
  FOR ALL TO authenticated USING (public.is_linked_super_admin()) WITH CHECK (public.is_linked_super_admin());

CREATE OR REPLACE FUNCTION public.configure_destination_tour_code_mapping(
  p_city_id text, p_state_code text, p_destination_short_code text
) RETURNS public.destination_tour_code_mappings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE result public.destination_tour_code_mappings%ROWTYPE;
BEGIN
  IF NOT public.is_linked_super_admin() THEN RAISE EXCEPTION 'Only an active linked Super Admin may configure destination code mappings'; END IF;
  IF upper(btrim(p_state_code)) !~ '^[A-Z0-9]{2,8}$' OR upper(btrim(p_destination_short_code)) !~ '^[A-Z0-9]{2,12}$' THEN RAISE EXCEPTION 'Invalid state or destination short code'; END IF;
  INSERT INTO public.destination_tour_code_mappings(city_id,state_code,destination_short_code)
    VALUES (p_city_id,upper(btrim(p_state_code)),upper(btrim(p_destination_short_code)))
    ON CONFLICT (city_id) DO UPDATE SET state_code=EXCLUDED.state_code,destination_short_code=EXCLUDED.destination_short_code
    WHERE public.destination_tour_code_mappings.next_number = 1
    RETURNING * INTO result;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mapping cannot change after a Tour Code has been issued'; END IF;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.create_destination_tour_with_generated_code(
  p_city_id text, p_title text, p_description text DEFAULT NULL
) RETURNS public.destination_tours
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE mapping public.destination_tour_code_mappings%ROWTYPE; result public.destination_tours%ROWTYPE; code text; n bigint;
BEGIN
  IF NOT public.is_linked_super_admin() THEN RAISE EXCEPTION 'Only an active linked Super Admin may create tours'; END IF;
  IF btrim(p_title) = '' THEN RAISE EXCEPTION 'Tour title is required'; END IF;
  SELECT * INTO mapping FROM public.destination_tour_code_mappings WHERE city_id=p_city_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Destination code mapping must be configured before creating a tour'; END IF;
  n:=mapping.next_number; code:=mapping.state_code||'-'||mapping.destination_short_code||lpad(n::text,3,'0');
  UPDATE public.destination_tour_code_mappings SET next_number=n+1 WHERE city_id=p_city_id;
  INSERT INTO public.destination_tours(id,city_id,tour_code,title,description) VALUES ('dt_'||pg_catalog.gen_random_uuid()::text,p_city_id,code,btrim(p_title),nullif(btrim(p_description),'')) RETURNING * INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.create_destination_tour_with_generated_code(text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_destination_tour_with_generated_code(text,text,text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.configure_destination_tour_code_mapping(text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.configure_destination_tour_code_mapping(text,text,text) TO authenticated, service_role;
ALTER FUNCTION public.create_destination_tour_with_generated_code(text,text,text) OWNER TO postgres;
ALTER FUNCTION public.configure_destination_tour_code_mapping(text,text,text) OWNER TO postgres;
COMMIT;
