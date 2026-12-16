-- CRM reviewed PDF brochure source persistence.
-- Source PDFs are not approved brochure costing versions.

BEGIN;

CREATE TABLE IF NOT EXISTS public.crm_reviewed_pdf_brochure_sources (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    uploaded_by uuid NOT NULL
        REFERENCES auth.users(id),

    original_filename text NOT NULL,

    storage_bucket text NOT NULL
        DEFAULT 'crm-brochure-pdfs',

    storage_path text NOT NULL UNIQUE,

    content_type text NOT NULL
        DEFAULT 'application/pdf',

    file_size_bytes bigint NOT NULL,

    sha256 text NOT NULL,

    review_status text NOT NULL
        DEFAULT 'Pending Review',

    created_at timestamptz NOT NULL
        DEFAULT now(),

    CONSTRAINT pdf_source_filename_required
        CHECK (length(trim(original_filename)) > 0),

    CONSTRAINT pdf_source_bucket_check
        CHECK (storage_bucket = 'crm-brochure-pdfs'),

    CONSTRAINT pdf_source_content_type_check
        CHECK (content_type = 'application/pdf'),

    CONSTRAINT pdf_source_size_check
        CHECK (
            file_size_bytes > 0
            AND file_size_bytes <= 52428800
        ),

    CONSTRAINT pdf_source_sha256_check
        CHECK (sha256 ~ '^[a-f0-9]{64}$'),

    CONSTRAINT pdf_source_review_status_check
        CHECK (
            review_status IN (
                'Pending Review',
                'Reviewed',
                'Rejected'
            )
        )
);

CREATE INDEX IF NOT EXISTS
    crm_pdf_sources_uploaded_by_idx
ON public.crm_reviewed_pdf_brochure_sources
    (uploaded_by, created_at DESC);

ALTER TABLE public.crm_reviewed_pdf_brochure_sources
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL
ON public.crm_reviewed_pdf_brochure_sources
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
ON public.crm_reviewed_pdf_brochure_sources
TO service_role;

COMMIT;
