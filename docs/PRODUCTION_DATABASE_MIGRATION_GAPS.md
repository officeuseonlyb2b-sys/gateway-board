# Production database migration additions

Apply the existing 25 `supabase/migrations` files first, in filename order, then apply these forward-only files in filename order:

1. `20261122100000_relational_hotel_master_compatibility.sql`
2. `20261122110000_portal_brochure_authority.sql`
3. `20261122120000_portal_publication_schema.sql`
4. `20261122130000_crm_routing_registry.sql`

The historical Drizzle hotel migration and both `staging-only-migrations` files must not also be applied to this production path. The new files carry their required schema forward and use the final linked-employee RLS helpers.

No production catalogue or initial Super Admin is seeded. Provision the first Auth account and linked active Super Admin through an approved administrative process before browser use. Edge Functions are also deployment prerequisites.

The portal tables intentionally have no direct `anon` or `authenticated` grants. Their checked-in Edge Functions use service-role database access only after validating the caller. Direct public portal reads are not implemented by this repository; adding them requires an approved public-data/RLS contract.

The SQL creates only fields and constraints demonstrably used by checked-in code. It does not create a storage bucket, upload policy, portal booking/order schema, public package-read policy, or business data; those contracts are not defined here.
