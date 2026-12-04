-- Tour Code is the immutable, cross-application business identifier.
-- UUID `id` remains the CRM primary/foreign key. This migration only adds data;
-- it never rewrites an existing non-null code or any related record.
BEGIN;

ALTER TABLE public.destination_tours
  ADD COLUMN IF NOT EXISTS tour_code text;

DO $$
DECLARE
  tour_row record;
  candidate text;
  base_code text;
  suffix integer;
BEGIN
  -- The ID-derived base is stable. Ordered collision handling is deterministic
  -- and also avoids a clash with a code already present on a restored database.
  FOR tour_row IN
    SELECT id FROM public.destination_tours
    WHERE tour_code IS NULL OR btrim(tour_code) = ''
    ORDER BY id
  LOOP
    base_code := left('LEGACY-' || upper(regexp_replace(tour_row.id, '[^A-Za-z0-9_-]', '_', 'g')), 56);
    candidate := base_code;
    suffix := 1;
    WHILE EXISTS (
      SELECT 1 FROM public.destination_tours
      WHERE lower(tour_code) = lower(candidate)
        AND id <> tour_row.id
    ) LOOP
      suffix := suffix + 1;
      candidate := left(base_code, 63 - length(suffix::text)) || '-' || suffix::text;
    END LOOP;
    UPDATE public.destination_tours
      SET tour_code = candidate
      WHERE id = tour_row.id AND (tour_code IS NULL OR btrim(tour_code) = '');
  END LOOP;
END
$$;

ALTER TABLE public.destination_tours
  ALTER COLUMN tour_code SET NOT NULL;

ALTER TABLE public.destination_tours
  ADD CONSTRAINT destination_tours_tour_code_format_check
  CHECK (tour_code = btrim(tour_code) AND tour_code ~ '^[A-Z0-9][A-Z0-9_-]{0,63}$');

CREATE UNIQUE INDEX destination_tours_tour_code_ci_key
  ON public.destination_tours (lower(tour_code));

CREATE OR REPLACE FUNCTION public.destination_tours_normalize_and_protect_tour_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.tour_code IS NULL OR btrim(NEW.tour_code) = '' THEN
    RAISE EXCEPTION 'tour_code is required' USING ERRCODE = 'not_null_violation';
  END IF;
  NEW.tour_code := upper(btrim(NEW.tour_code));
  IF TG_OP = 'UPDATE' AND NEW.tour_code IS DISTINCT FROM OLD.tour_code THEN
    RAISE EXCEPTION 'tour_code is immutable once created' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.destination_tours_normalize_and_protect_tour_code() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS destination_tours_protect_tour_code ON public.destination_tours;
CREATE TRIGGER destination_tours_protect_tour_code
  BEFORE INSERT OR UPDATE ON public.destination_tours
  FOR EACH ROW EXECUTE FUNCTION public.destination_tours_normalize_and_protect_tour_code();

COMMENT ON COLUMN public.destination_tours.tour_code IS
  'Immutable case-insensitive unique Tour Code: public business key for MP Portal and Itinerary Builder; internal joins retain id.';

COMMIT;
