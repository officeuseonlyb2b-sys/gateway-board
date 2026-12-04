-- PREPARED ONLY: apply after isolated verification.
BEGIN;
ALTER TABLE public.destination_tour_bulk_audit ADD COLUMN IF NOT EXISTS result jsonb NOT NULL DEFAULT '{}'::jsonb;
-- Keep the concurrency token authoritative: clients never generate updated_at.
CREATE OR REPLACE FUNCTION public.destination_tours_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.destination_tours_set_updated_at() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS destination_tours_set_updated_at ON public.destination_tours;
CREATE TRIGGER destination_tours_set_updated_at
  BEFORE UPDATE ON public.destination_tours
  FOR EACH ROW EXECUTE FUNCTION public.destination_tours_set_updated_at();

CREATE OR REPLACE FUNCTION public.bulk_edit_destination_tours(
  p_tour_ids text[], p_change_title boolean, p_title text, p_change_description boolean, p_description text,
  p_expected_updated_at jsonb
) RETURNS SETOF public.destination_tours
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ids text[]; affected integer; changed jsonb; edit_audit_id bigint;
BEGIN
  IF NOT public.is_linked_super_admin() THEN RAISE EXCEPTION 'Only an active linked Super Admin may bulk edit tours'; END IF;
  IF cardinality(p_tour_ids) IS NULL OR cardinality(p_tour_ids)<1 OR cardinality(p_tour_ids)>200 THEN RAISE EXCEPTION 'Select between 1 and 200 tours'; END IF;
  SELECT array_agg(DISTINCT value) INTO ids FROM unnest(p_tour_ids) value;
  IF cardinality(ids) IS NULL OR cardinality(ids)<1 THEN RAISE EXCEPTION 'Select between 1 and 200 unique tours'; END IF;
  IF NOT p_change_title AND NOT p_change_description THEN RAISE EXCEPTION 'Select at least one editable field'; END IF;
  IF p_change_title AND btrim(coalesce(p_title,''))='' THEN RAISE EXCEPTION 'Tour Title cannot be blank'; END IF;
  PERFORM 1 FROM public.destination_tours WHERE id=ANY(ids) FOR UPDATE;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>cardinality(ids) THEN RAISE EXCEPTION 'One or more selected tours no longer exist'; END IF;
  -- Cast the client value back to timestamptz. PostgREST serialises timestamps
  -- differently from PostgreSQL's ::text representation, so string comparison
  -- would reject an otherwise current row.
  IF EXISTS (SELECT 1 FROM public.destination_tours t WHERE t.id=ANY(ids) AND ((p_expected_updated_at->>t.id) IS NULL OR (p_expected_updated_at->>t.id)::timestamptz IS DISTINCT FROM t.updated_at)) THEN RAISE EXCEPTION 'One or more tours changed since preview; refresh and retry'; END IF;
  changed:=jsonb_build_object('title',p_change_title,'description',p_change_description);
  INSERT INTO public.destination_tour_bulk_audit(action,actor_id,tour_ids,detail) SELECT 'edit',auth.uid(),ids,jsonb_build_object('changed_fields',changed,'before',jsonb_agg(jsonb_build_object('id',id,'title',title,'description',description,'updated_at',updated_at))) FROM public.destination_tours WHERE id=ANY(ids) RETURNING audit_id INTO edit_audit_id;
  UPDATE public.destination_tours SET title=CASE WHEN p_change_title THEN btrim(p_title) ELSE title END,description=CASE WHEN p_change_description THEN nullif(btrim(coalesce(p_description,'')),'') ELSE description END,updated_at=clock_timestamp() WHERE id=ANY(ids);
  UPDATE public.destination_tour_bulk_audit SET result=jsonb_build_object('updated_count',cardinality(ids),'after',(SELECT jsonb_agg(jsonb_build_object('id',id,'title',title,'description',description,'updated_at',updated_at)) FROM public.destination_tours WHERE id=ANY(ids))) WHERE audit_id=edit_audit_id;
  RETURN QUERY SELECT * FROM public.destination_tours WHERE id=ANY(ids) ORDER BY id;
END $$;
REVOKE ALL ON FUNCTION public.bulk_edit_destination_tours(text[],boolean,text,boolean,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.bulk_edit_destination_tours(text[],boolean,text,boolean,text,jsonb) TO authenticated;
ALTER FUNCTION public.bulk_edit_destination_tours(text[],boolean,text,boolean,text,jsonb) OWNER TO postgres;
COMMIT;
