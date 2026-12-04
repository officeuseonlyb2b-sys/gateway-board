-- Read-only post-migration validation. Run as a database administrator.
SELECT to_regclass('public.hotel_cities') AS hotel_cities,
       to_regclass('public.hotel_rates') AS hotel_rates,
       to_regclass('public.crm_routing_registry') AS crm_routing_registry,
       to_regclass('public.portal_brochure_snapshots') AS portal_brochure_snapshots,
       to_regclass('public.portal_packages') AS portal_packages,
       to_regprocedure('public.authoritative_jsonb_sha256(jsonb)') AS hash_function,
       to_regprocedure('public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)') AS brochure_rpc;

SELECT c.relname, c.relrowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN (
  'hotel_cities','hotels','hotel_rooms','hotel_rates','crm_routing_registry',
  'portal_b2b_agents','portal_brochure_snapshots','portal_packages','portal_package_prices','portal_package_revisions'
)
ORDER BY c.relname;

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema='public' AND table_name='brochure_versions'
  AND column_name IN ('route_fingerprint','authoritative_snapshot_hash')
ORDER BY column_name;

SELECT tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname='public' AND tablename IN ('hotel_cities','hotels','hotel_rooms','hotel_rates','crm_routing_registry')
ORDER BY tablename, policyname;
