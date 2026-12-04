-- Rollback compatibility for legacy CRM clients.
--
-- Older frontend versions omit tour_code on INSERT.
-- Generate a valid, unique-by-randomness LEGACY code for those inserts.
--
-- Explicit tour_code values remain unchanged.
-- Explicit NULL/blank values remain rejected by existing triggers.
-- Existing rows, aliases, audit history, and RLS remain unchanged.

BEGIN;

ALTER TABLE public.destination_tours
  ALTER COLUMN tour_code SET DEFAULT (
    'LEGACY-' ||
    upper(replace(pg_catalog.gen_random_uuid()::text, '-', ''))
  );

COMMIT;
