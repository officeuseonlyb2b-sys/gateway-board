-- Additive, reversible soft-delete metadata for CRM routing registry.
-- No existing routing, quotation, itinerary, or programme row is deleted.
-- Apply only after operator reviews the current schema and confirms a backup.
ALTER TABLE public.crm_routing_registry
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES auth.users(id);

COMMENT ON COLUMN public.crm_routing_registry.deleted_at IS
  'Null means visible; populated means recoverably removed from active Itinerary Master. Programme Code and routing history remain reserved.';
