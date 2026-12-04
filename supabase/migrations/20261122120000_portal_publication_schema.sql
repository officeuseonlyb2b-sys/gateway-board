-- Private publication workflow storage.  Edge Functions use service_role only
-- after authenticating the caller; no direct browser grants are made here.
BEGIN;
CREATE TABLE public.portal_b2b_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.portal_brochure_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), brochure_version_id uuid NOT NULL REFERENCES public.brochure_versions(id) ON DELETE RESTRICT,
  programme_id text NOT NULL, route_fingerprint text NOT NULL, version integer NOT NULL CHECK (version > 0),
  source_quote_id text NOT NULL, source_quote_hash text NOT NULL,
  authoritative_snapshot_hash text NOT NULL CHECK (authoritative_snapshot_hash ~ '^[a-f0-9]{64}$'),
  snapshot_hash text NOT NULL CHECK (snapshot_hash ~ '^[a-f0-9]{64}$'), approved_snapshot jsonb NOT NULL,
  coverage_state text NOT NULL, approval_state text NOT NULL CHECK (approval_state IN ('Pending','Approved','Rejected')),
  submitted_by uuid NOT NULL REFERENCES auth.users(id), submitted_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES auth.users(id), approved_at timestamptz,
  rejected_by uuid REFERENCES auth.users(id), rejected_at timestamptz,
  verification_method text, attestation_reference text, reviewer_remarks text, rejection_reason text,
  CHECK ((approval_state = 'Pending' AND approved_at IS NULL AND rejected_at IS NULL) OR approval_state IN ('Approved','Rejected')),
  UNIQUE (brochure_version_id, snapshot_hash)
);
CREATE TABLE public.portal_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), programme_id text NOT NULL, programme_code text NOT NULL,
  itinerary_id text NOT NULL, slug text NOT NULL UNIQUE, current_revision integer NOT NULL CHECK (current_revision > 0),
  publication_state text NOT NULL CHECK (publication_state = 'published'), public_payload jsonb NOT NULL,
  brochure_version_id uuid NOT NULL REFERENCES public.brochure_versions(id) ON DELETE RESTRICT,
  approved_snapshot_id uuid NOT NULL REFERENCES public.portal_brochure_snapshots(id) ON DELETE RESTRICT,
  banner_bucket text NOT NULL, banner_path text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (programme_id, itinerary_id)
);
CREATE TABLE public.portal_package_prices (
  package_id uuid NOT NULL REFERENCES public.portal_packages(id) ON DELETE CASCADE,
  brochure_version_id uuid NOT NULL REFERENCES public.brochure_versions(id) ON DELETE RESTRICT,
  scenario_id text NOT NULL, programme_id text NOT NULL, route_fingerprint text NOT NULL, pax integer NOT NULL CHECK (pax > 0),
  hotel_category text NOT NULL, accommodation_option_id text NOT NULL, transport_variation_id text NOT NULL,
  transport_description text NOT NULL, occupancy text NOT NULL, validity_from date NOT NULL, validity_till date NOT NULL,
  selling_price_per_person numeric(14,2) NOT NULL CHECK (selling_price_per_person > 0), currency char(3) NOT NULL DEFAULT 'INR',
  CHECK (validity_till >= validity_from), PRIMARY KEY (package_id, brochure_version_id, scenario_id)
);
CREATE TABLE public.portal_package_revisions (
  package_id uuid NOT NULL REFERENCES public.portal_packages(id) ON DELETE CASCADE, revision integer NOT NULL CHECK (revision > 0),
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'), public_payload jsonb NOT NULL,
  brochure_version_id uuid NOT NULL REFERENCES public.brochure_versions(id) ON DELETE RESTRICT,
  published_by uuid NOT NULL REFERENCES auth.users(id), published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (package_id, revision), UNIQUE (package_id, content_hash)
);
CREATE INDEX portal_package_prices_lookup_idx ON public.portal_package_prices (package_id, brochure_version_id, pax, accommodation_option_id, transport_variation_id, occupancy, validity_from, validity_till);
CREATE INDEX portal_snapshots_review_idx ON public.portal_brochure_snapshots (approval_state, submitted_at);

CREATE OR REPLACE FUNCTION public.portal_publication_touch_updated_at() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.portal_publication_touch_updated_at() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER portal_b2b_agents_touch BEFORE UPDATE ON public.portal_b2b_agents FOR EACH ROW EXECUTE FUNCTION public.portal_publication_touch_updated_at();
CREATE TRIGGER portal_packages_touch BEFORE UPDATE ON public.portal_packages FOR EACH ROW EXECUTE FUNCTION public.portal_publication_touch_updated_at();
ALTER TABLE public.portal_b2b_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_brochure_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_package_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_package_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_b2b_agents, public.portal_brochure_snapshots, public.portal_packages, public.portal_package_prices, public.portal_package_revisions FROM PUBLIC, anon, authenticated;
COMMIT;
