-- PREPARED ONLY. Review/apply in isolated staging after dependency policy approval.
BEGIN;
CREATE TABLE public.destination_tour_bulk_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('preview','edit','delete_request')),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  tour_ids text[] NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.destination_tour_bulk_audit OWNER TO postgres;
ALTER TABLE public.destination_tour_bulk_audit ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.destination_tour_bulk_audit TO authenticated;
CREATE POLICY destination_tour_bulk_audit_read ON public.destination_tour_bulk_audit FOR SELECT TO authenticated USING (public.is_linked_super_admin());

CREATE OR REPLACE FUNCTION public.preview_destination_tour_bulk(p_tour_ids text[])
RETURNS TABLE(id text, title text, tour_code text, can_edit boolean, can_delete boolean, dependency_reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT public.is_linked_super_admin() THEN RAISE EXCEPTION 'Only an active linked Super Admin may preview bulk operations'; END IF;
  IF cardinality(p_tour_ids) IS NULL OR cardinality(p_tour_ids)>200 THEN RAISE EXCEPTION 'Select between 1 and 200 tours'; END IF;
  INSERT INTO public.destination_tour_bulk_audit(action,actor_id,tour_ids) VALUES('preview',auth.uid(),p_tour_ids);
  RETURN QUERY SELECT t.id,t.title,t.tour_code,true,false,'Deletion remains disabled until quotation/itinerary dependency policy is implemented' FROM public.destination_tours t WHERE t.id=ANY(p_tour_ids);
END $$;
REVOKE ALL ON FUNCTION public.preview_destination_tour_bulk(text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.preview_destination_tour_bulk(text[]) TO authenticated;
ALTER FUNCTION public.preview_destination_tour_bulk(text[]) OWNER TO postgres;
COMMIT;
