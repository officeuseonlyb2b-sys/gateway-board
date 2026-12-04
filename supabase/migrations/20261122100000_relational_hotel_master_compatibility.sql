-- Production relational hotel master.  This supersedes the old Drizzle-only
-- schema with the current linked-employee authorization model.
BEGIN;

CREATE TABLE IF NOT EXISTS public.hotel_cities (
  id text PRIMARY KEY, name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.hotels (
  id text PRIMARY KEY, city_id text NOT NULL REFERENCES public.hotel_cities(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  name text NOT NULL, hotel_category text NOT NULL, hotel_type text,
  contact_name text NOT NULL DEFAULT '', contact_phone text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '',
  has_wifi boolean NOT NULL DEFAULT false, has_pool boolean NOT NULL DEFAULT false, address text NOT NULL DEFAULT '',
  blackout_ranges jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.hotel_rooms (
  id text PRIMARY KEY, hotel_id text NOT NULL REFERENCES public.hotels(id) ON UPDATE CASCADE ON DELETE CASCADE,
  name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.hotel_rates (
  id text PRIMARY KEY, room_id text NOT NULL REFERENCES public.hotel_rooms(id) ON UPDATE CASCADE ON DELETE CASCADE,
  validity_start date NOT NULL, validity_end date NOT NULL, season_label text NOT NULL DEFAULT 'Season', meal_plan text NOT NULL,
  double_rate numeric NOT NULL DEFAULT 0, single_rate numeric NOT NULL DEFAULT 0, quad_rate numeric,
  extra_bed_rate numeric NOT NULL DEFAULT 0, cwb_rate numeric, cwb_rule_text text, lunch_rate numeric, dinner_rate numeric,
  extra_breakfast_rate numeric, xmas_supplement numeric, xmas_supplement_type text, xmas_date_from date, xmas_date_to date,
  newyear_supplement numeric, newyear_supplement_type text, newyear_date_from date, newyear_date_to date, remarks text,
  include_in_quote boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (validity_end >= validity_start)
);

CREATE UNIQUE INDEX IF NOT EXISTS hotel_cities_name_unique_idx ON public.hotel_cities (lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS hotels_city_name_unique_idx ON public.hotels (city_id, lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS hotel_rooms_hotel_name_unique_idx ON public.hotel_rooms (hotel_id, lower(btrim(name)));
CREATE INDEX IF NOT EXISTS hotel_rates_room_idx ON public.hotel_rates(room_id);
CREATE INDEX IF NOT EXISTS hotel_rates_validity_idx ON public.hotel_rates(validity_start, validity_end);

CREATE OR REPLACE FUNCTION public.hotel_master_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.hotel_master_touch_updated_at() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS hotel_cities_updated_at ON public.hotel_cities;
DROP TRIGGER IF EXISTS hotels_updated_at ON public.hotels;
DROP TRIGGER IF EXISTS hotel_rooms_updated_at ON public.hotel_rooms;
DROP TRIGGER IF EXISTS hotel_rates_updated_at ON public.hotel_rates;
CREATE TRIGGER hotel_cities_updated_at BEFORE UPDATE ON public.hotel_cities FOR EACH ROW EXECUTE FUNCTION public.hotel_master_touch_updated_at();
CREATE TRIGGER hotels_updated_at BEFORE UPDATE ON public.hotels FOR EACH ROW EXECUTE FUNCTION public.hotel_master_touch_updated_at();
CREATE TRIGGER hotel_rooms_updated_at BEFORE UPDATE ON public.hotel_rooms FOR EACH ROW EXECUTE FUNCTION public.hotel_master_touch_updated_at();
CREATE TRIGGER hotel_rates_updated_at BEFORE UPDATE ON public.hotel_rates FOR EACH ROW EXECUTE FUNCTION public.hotel_master_touch_updated_at();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_cities','hotels','hotel_rooms','hotel_rates'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS single_super_admin_access ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS single_super_admin_restriction ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS hotel_master_read ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS hotel_master_write ON public.%I', t);
    -- Names used by the historical Drizzle migration.  They are permissive,
    -- so retaining them would bypass the linked-employee model.
    EXECUTE format('DROP POLICY IF EXISTS "Signed-in users read hotel cities" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Signed-in users read hotels" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Signed-in users read hotel rooms" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Signed-in users read hotel rates" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Hotel editors create cities" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Hotel editors create hotels" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Hotel editors create rooms" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Hotel editors create rates" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Hotel editors update cities" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Hotel editors update hotels" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Hotel editors update rooms" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Hotel editors update rates" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins delete hotel cities" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins delete hotels" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins delete hotel rooms" ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins delete hotel rates" ON public.%I', t);
    EXECUTE format('CREATE POLICY hotel_master_read ON public.%I FOR SELECT TO authenticated USING (public.is_linked_costing_master_reader())', t);
    EXECUTE format('CREATE POLICY hotel_master_write ON public.%I FOR ALL TO authenticated USING (public.is_linked_super_admin()) WITH CHECK (public.is_linked_super_admin())', t);
  END LOOP;
END $$;

ALTER TABLE public.hotel_cities REPLICA IDENTITY FULL;
ALTER TABLE public.hotels REPLICA IDENTITY FULL;
ALTER TABLE public.hotel_rooms REPLICA IDENTITY FULL;
ALTER TABLE public.hotel_rates REPLICA IDENTITY FULL;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_cities','hotels','hotel_rooms','hotel_rates'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename=t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;
COMMIT;
