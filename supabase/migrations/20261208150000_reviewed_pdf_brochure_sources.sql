-- Reviewed CRM Draft PDFs are valid source DOCUMENTS, not immutable CRM quotation snapshots.
-- Their original bytes must be retained privately for a DIFFERENT pricing approver
-- to inspect before the independent Portal snapshot can ever become Approved.
BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('crm-reviewed-brochure-pdfs-private', 'crm-reviewed-brochure-pdfs-private', false, 15728640, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.crm_reviewed_pdf_brochure_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brochure_version_id uuid NOT NULL UNIQUE REFERENCES public.brochure_versions(id) ON DELETE RESTRICT,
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
CREATE INDEX IF NOT EXISTS crm_pdf_brochure_sources_review_idx
  ON public.crm_reviewed_pdf_brochure_sources (programme_id, submitted_at DESC);

ALTER TABLE public.crm_reviewed_pdf_brochure_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_reviewed_pdf_brochure_sources FROM PUBLIC, anon, authenticated;
-- Edge functions use service_role after checking the caller and authorisation.
-- Do not enable direct anonymous access to the source documents or price drafts.
COMMIT;
