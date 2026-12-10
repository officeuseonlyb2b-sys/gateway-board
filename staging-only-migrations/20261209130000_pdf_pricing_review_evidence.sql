-- STAGING ONLY: separate the existing PDF-upload source table from immutable
-- Brochure pricing review evidence. Never expose private original files to anon.
BEGIN;
INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
VALUES ('crm-reviewed-brochure-pdfs-private','crm-reviewed-brochure-pdfs-private',false,15728640,ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.crm_reviewed_pdf_pricing_evidence (
  brochure_version_id uuid PRIMARY KEY REFERENCES public.brochure_versions(id) ON DELETE RESTRICT,
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  source_quote_id text NOT NULL CHECK (source_quote_id LIKE 'pdf:sha256:%'),
  programme_id text NOT NULL,
  route_fingerprint text NOT NULL,
  storage_bucket text NOT NULL CHECK (storage_bucket = 'crm-reviewed-brochure-pdfs-private'),
  storage_path text NOT NULL,
  source_filename text NOT NULL,
  submitted_by uuid NOT NULL REFERENCES auth.users(id),
  submitted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_pdf_pricing_evidence_programme_idx
  ON public.crm_reviewed_pdf_pricing_evidence(programme_id,submitted_at DESC);
ALTER TABLE public.crm_reviewed_pdf_pricing_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_reviewed_pdf_pricing_evidence FROM PUBLIC,anon,authenticated;
-- The protected Edge function uses the service role; explicit grants do not expose
-- the evidence to browsers or general authenticated users.
GRANT SELECT, INSERT ON public.crm_reviewed_pdf_pricing_evidence TO service_role;
COMMIT;
