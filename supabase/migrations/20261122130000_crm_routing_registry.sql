-- Production counterpart of the staging registry.  Direct browser access is
-- read-only for active linked costing readers; Edge Functions use service_role.
BEGIN;
CREATE TABLE IF NOT EXISTS public.crm_routing_registry (
  programme_id text PRIMARY KEY CHECK (length(trim(programme_id)) BETWEEN 1 AND 120),
  programme_code text NOT NULL UNIQUE CHECK (length(trim(programme_code)) BETWEEN 1 AND 80),
  programme_name text NOT NULL CHECK (length(trim(programme_name)) BETWEEN 1 AND 240),
  itinerary_id text NOT NULL UNIQUE CHECK (length(trim(itinerary_id)) BETWEEN 1 AND 160),
  nights integer NOT NULL CHECK (nights BETWEEN 1 AND 365), days integer NOT NULL CHECK (days = nights + 1),
  start_city text NOT NULL CHECK (length(trim(start_city)) BETWEEN 1 AND 160), end_city text NOT NULL CHECK (length(trim(end_city)) BETWEEN 1 AND 160),
  routing jsonb NOT NULL CHECK (jsonb_typeof(routing) = 'array' AND jsonb_array_length(routing) = days),
  overnight_cities jsonb NOT NULL CHECK (jsonb_typeof(overnight_cities) = 'array' AND jsonb_array_length(overnight_cities) = nights),
  routing_fingerprint text NOT NULL CHECK (length(trim(routing_fingerprint)) BETWEEN 16 AND 256), active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL REFERENCES auth.users(id)
);
ALTER TABLE public.crm_routing_registry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_routing_registry FROM PUBLIC, anon;
GRANT SELECT ON public.crm_routing_registry TO authenticated;
DROP POLICY IF EXISTS single_super_admin_access ON public.crm_routing_registry;
DROP POLICY IF EXISTS single_super_admin_restriction ON public.crm_routing_registry;
DROP POLICY IF EXISTS crm_routing_registry_read ON public.crm_routing_registry;
CREATE POLICY crm_routing_registry_read ON public.crm_routing_registry FOR SELECT TO authenticated USING (active AND public.is_linked_costing_master_reader());
CREATE OR REPLACE FUNCTION public.crm_routing_registry_touch_updated_at() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.crm_routing_registry_touch_updated_at() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS crm_routing_registry_touch ON public.crm_routing_registry;
CREATE TRIGGER crm_routing_registry_touch BEFORE UPDATE ON public.crm_routing_registry FOR EACH ROW EXECUTE FUNCTION public.crm_routing_registry_touch_updated_at();
COMMIT;
