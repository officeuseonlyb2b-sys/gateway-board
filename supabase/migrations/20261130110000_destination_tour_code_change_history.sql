-- Forward-only successor to 20261130100000_destination_tour_code.sql.
-- Tour UUIDs remain the only internal foreign key. Codes are editable by the
-- existing active linked Super Admin authority, with permanent aliases/audit.
BEGIN;

CREATE TABLE IF NOT EXISTS public.destination_tour_code_aliases (
  old_tour_code text PRIMARY KEY,
  tour_id text NOT NULL REFERENCES public.destination_tours(id) ON DELETE RESTRICT,
  retired_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  retired_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT destination_tour_code_aliases_format_check
    CHECK (old_tour_code = btrim(old_tour_code) AND old_tour_code ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$')
);

CREATE TABLE IF NOT EXISTS public.destination_tour_code_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tour_id text NOT NULL REFERENCES public.destination_tours(id) ON DELETE RESTRICT,
  old_tour_code text NOT NULL,
  new_tour_code text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT destination_tour_code_audit_old_format_check
    CHECK (old_tour_code = btrim(old_tour_code) AND old_tour_code ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$'),
  CONSTRAINT destination_tour_code_audit_new_format_check
    CHECK (new_tour_code = btrim(new_tour_code) AND new_tour_code ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$')
);
CREATE INDEX IF NOT EXISTS destination_tour_code_audit_tour_changed_idx
  ON public.destination_tour_code_audit (tour_id, changed_at DESC);

ALTER TABLE public.destination_tour_code_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.destination_tour_code_audit ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.destination_tour_code_aliases, public.destination_tour_code_audit TO authenticated;
GRANT ALL ON public.destination_tour_code_aliases, public.destination_tour_code_audit TO service_role;

DROP POLICY IF EXISTS destination_tour_code_aliases_read ON public.destination_tour_code_aliases;
CREATE POLICY destination_tour_code_aliases_read ON public.destination_tour_code_aliases
  FOR SELECT TO authenticated USING (public.is_linked_costing_master_reader());
DROP POLICY IF EXISTS destination_tour_code_audit_read ON public.destination_tour_code_audit;
CREATE POLICY destination_tour_code_audit_read ON public.destination_tour_code_audit
  FOR SELECT TO authenticated USING (public.is_linked_super_admin());

-- Replaces the prior immutable-code trigger. Direct clients cannot write the
-- two history tables (no INSERT policy); this trigger is the only write path.
CREATE OR REPLACE FUNCTION public.destination_tours_normalize_and_protect_tour_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.tour_code IS NULL OR btrim(NEW.tour_code) = '' THEN
    RAISE EXCEPTION 'tour_code is required' USING ERRCODE = 'not_null_violation';
  END IF;
  NEW.tour_code := upper(btrim(NEW.tour_code));

  -- Retired codes are reserved forever for their original tour. This prevents
  -- old Portal/Itinerary references from becoming ambiguous.
  IF EXISTS (
    SELECT 1 FROM public.destination_tour_code_aliases alias
    WHERE alias.old_tour_code = NEW.tour_code
  ) THEN
    RAISE EXCEPTION 'tour_code is reserved as a historical code' USING ERRCODE = 'unique_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.tour_code IS DISTINCT FROM OLD.tour_code THEN
    IF NOT public.is_linked_super_admin() THEN
      RAISE EXCEPTION 'Only an active linked Super Admin may change a Tour Code' USING ERRCODE = 'insufficient_privilege';
    END IF;
    INSERT INTO public.destination_tour_code_aliases (old_tour_code, tour_id, retired_by)
      VALUES (OLD.tour_code, OLD.id, auth.uid());
    INSERT INTO public.destination_tour_code_audit (tour_id, old_tour_code, new_tour_code, changed_by)
      VALUES (OLD.id, OLD.tour_code, NEW.tour_code, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.destination_tours_normalize_and_protect_tour_code() FROM PUBLIC, anon, authenticated;

-- Code-first, alias-aware integration contract. Consumers receive the current
-- code and UUID even when they ask with an old code.
CREATE OR REPLACE VIEW public.destination_tour_code_lookup
WITH (security_invoker = true)
AS
  SELECT tour.tour_code AS lookup_code, tour.id AS tour_id, tour.tour_code,
         tour.city_id, tour.title, tour.description, false AS is_historical_code
  FROM public.destination_tours tour
  UNION ALL
  SELECT alias.old_tour_code AS lookup_code, tour.id AS tour_id, tour.tour_code,
         tour.city_id, tour.title, tour.description, true AS is_historical_code
  FROM public.destination_tour_code_aliases alias
  JOIN public.destination_tours tour ON tour.id = alias.tour_id;
GRANT SELECT ON public.destination_tour_code_lookup TO authenticated, service_role;

COMMENT ON VIEW public.destination_tour_code_lookup IS
  'Code-to-current-tour lookup. lookup_code accepts active or retired Tour Codes; joins remain tour_id.';

COMMIT;
