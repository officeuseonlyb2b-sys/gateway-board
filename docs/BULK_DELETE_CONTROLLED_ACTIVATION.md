# Bulk Delete — Controlled Activation Plan

## Current status

- Source code for all four UIs calls `bulk_delete_costing_master_rows`; the intended RPC is audited, dependency-checked, and restricted to an active linked Super Admin. The supplied CRM database does not currently have that RPC or its audit table installed.
- Disposable-browser tests previously passed for Delete Selected and Delete All in Destinations, Entrances, Guides, and Activities. Quotation dependency rejection, typed confirmations, audit backups, and rollback were verified.
- A 910,309-byte custom-format backup of `crm_bulk_browser_20261201_copilot_01` was created and verified locally. It is a disposable clone, not a backup of the database below.
- Read-only SSH preflight on 1 December 2026 confirmed the supplied host contains container `enchanting-crm-staging-db`, image `public.ecr.aws/supabase/postgres:17.11.0.002`, volume `enchanting-crm-staging-pgdata`, and database `crm_migration_test`. The user identified this as LIVE business data, but its names/volume identify it as staging/test. Resolve that environment-label conflict before applying migrations or enabling deletion.
- A full custom-format database dump of the exact supplied DB was created on the host at `/root/crm-preactivation-backups/crm_migration_test-pre-delete-20261201T092328Z.dump`. `pg_restore -l` succeeded; size 932,196 bytes; mode 0600; SHA-256 `9f7cd0b8866051c10789091d49e04c7c558f0b28af1071f6d8ba661406d9ba75`. This is a server-side backup; it was not copied into the workspace.
- After the one-time-cleanup request, a fresh default-ACL/full custom-format dump was created at `/root/crm-preactivation-backups/crm_migration_test-verified-20261201T093652Z.dump`. It was listed and restored into a unique temporary database on the same host; 344 non-system catalog objects restored, the temporary database was removed, archive size 933,357 bytes, mode 0600, SHA-256 `3e35e8bb71a90b0c0b8387b476ce5e69be069043b8784396d30876177ffd2832`. The dump includes `auth.users` and `public.app_master_state`; it remains server-side and was not copied into the workspace.
- The target reports PostgreSQL 17.11 and `supabase_admin`. Five of fourteen checked versions are recorded (`20261121123000`, `20261122100000`, `20261122110000`, `20261122120000`, `20261122130000`); the nine versions listed below after those are absent from `supabase_migrations.schema_migrations`.
- `public.bulk_delete_costing_master_rows`, `public.costing_master_delete_dependency_report`, `public.costing_master_jsonb_has_target`, `public.destination_tour_bulk_audit`, `public.costing_master_bulk_audit`, and `public.costing_master_bulk_delete_audit` are absent on the target. Therefore, the tested bulk-delete RPC and pre-delete audit backup are not installed there.
- `public.is_linked_super_admin()` exists as a `SECURITY DEFINER` function owned by `postgres` and checks linked employee role/status, but its current ACL allows `anon` to execute it. Its body returns only a boolean; revoke public/anon execution in the reviewed migration and grant only the required roles.
- `destination_cities` and `destination_tours` have RLS enabled. Their direct DELETE privileges exist for `anon` and `authenticated`, and legacy permissive Admin policies exist; a restrictive `costing_master_delete_gate` intersects these policies with `is_linked_super_admin()`. Preserve/verify that restrictive guard and remove unnecessary direct DELETE grants in the reviewed migration. The bulk UI must use only the RPC.
- Both `.env.local` and `.env.staging.local` still point to `crm-api.enchantingmp.com`; remote delete flags remain unset. No migration was applied, no business row was changed, and no deployment was made. The gateway is explicitly rejected by the staging gate.

## Go / no-go requirements

Do not enable either delete flag until all items below are satisfied for the exact target. The supplied DB is currently labeled LIVE by the owner but named `crm_migration_test` on staging-named infrastructure; this mismatch is a hard stop, not permission to assume either staging or production.

1. Record the target Supabase project ref, database name, exact API origin, and environment owner approval. Stop if the target resolves to the existing CRM/LIVE environment or its identity is ambiguous.
2. Connect using a read-only preflight first. Verify `current_database()`, project ref, RLS status, RPC signatures/owners, `is_linked_super_admin()`, authenticated-only function execution, and the audit table/policy.
3. Verify the migration history and prerequisites. The supplied target records only the first five versions below; the rest are absent, as are the delete RPC/audit objects. Review the complete applicable migration sequence and apply only verified missing migrations in filename order:
   - `20261121123000_app_master_state_compatibility_guard.sql` (recorded)
   - `20261122100000_relational_hotel_master_compatibility.sql` (recorded)
   - `20261122110000_portal_brochure_authority.sql` (recorded)
   - `20261122120000_portal_publication_schema.sql` (recorded)
   - `20261122130000_crm_routing_registry.sql` (recorded)
   - `20261125110000_crm_query_soft_delete.sql` (not recorded)
   - `20261130100000_destination_tour_code.sql`
   - `20261130110000_destination_tour_code_change_history.sql`
   - `20261130120000_destination_tour_code_legacy_insert_default.sql`
   - `20261201100000_destination_tour_code_allocator.sql`
   - `20261201110000_destination_tour_bulk_contract.sql`
   - `20261201120000_destination_tour_bulk_edit.sql`
   - `20261201130000_costing_master_bulk_edit_rpc.sql`
   - `20261201140000_costing_master_bulk_delete_rpc.sql`
   Include a reviewed security correction that explicitly revokes `EXECUTE` on `is_linked_super_admin()` from `PUBLIC` and `anon`, and confirms direct DELETE policies remain restrictive Super-Admin-only. Do not apply a migration until the target label conflict is resolved.
4. A full custom-format backup already exists at the path above and is verified. Before any future migration or activation, make a **fresh** backup after the target identity is resolved, verify `pg_restore -l`, record the SHA-256, and rehearse restore into a fresh disposable clone. The current backup is on the remote host under root-only permissions; keep it access-controlled.
5. On that clone, run the rollback-only SQL authorization/dependency/audit tests and `scripts/test-bulk-ui-browser.mjs` using uniquely generated synthetic records. Confirm all four modules pass selected and scoped deletes, exact typed Delete All confirmations, dependency blocks, and restoration. Never use existing customer records for the rehearsal.
6. Confirm the application connection is using the same verified target and that the deployment mode matches it. The current gate supports verified isolated-local and exact-URL staging builds; it rejects `crm-api.enchantingmp.com`. Production requires a separately reviewed production-mode gate change, not just changing environment flags.
7. Only after written approval, set the exact verified staging target and enable the two delete flags in that staging environment. Do not copy these settings into local defaults or production. Production requires a separate explicit approval and a separately reviewed gate change.

## Staging-only environment settings (leave unset until approved)

```dotenv
VITE_APP_ENVIRONMENT=staging
VITE_BULK_MUTATION_TARGET=staging-verified
VITE_BULK_MUTATION_EXPECTED_URL=https://<verified-staging-api-origin>
VITE_ENABLE_COSTING_MASTER_BULK_DELETE=true
VITE_ENABLE_DESTINATION_BULK_DELETE=true
```

The build must use `--mode staging`; the runtime API URL must exactly match `VITE_BULK_MUTATION_EXPECTED_URL`. `crm-api.enchantingmp.com` is rejected. The flags are intentionally absent from `.env.local` and `.env.staging.local` until the target is proven distinct from the existing CRM.

## Production activation steps — approval required; not executed

1. Resolve the LIVE-vs-staging identity conflict. Supply and independently verify the actual production database container/cluster, database name, project ref, API origin, and production volume. Do not use the currently inspected `enchanting-crm-staging-db` / `crm_migration_test` as production merely because it contains CRM tables.
2. Take a fresh full custom-format dump of the verified production database to an approved root-only backup location. Record the archive SHA-256, verify with `pg_restore -l`, and restore a copy into an isolated clone. The backup already created above belongs to the supplied staging-named target and is not proof of a separate production target.
3. On the isolated restore, apply the missing reviewed migrations and the `anon`-execution correction. Confirm migration history, function ownership/security-definer status, authenticated-only RPC execution, RLS, Super Admin linkage, audit policies, direct table delete restrictions, and every quotation/itinerary/routing/Portal dependency path.
4. Run `scripts/test-costing-master-bulk-delete.sql` and `scripts/test-bulk-ui-browser.mjs` only against that isolated clone. Use generated records and verify rollback/backup restoration. Do not use existing business records as test fixtures.
5. Review the rollback method. Migration transactions can be rolled back before commit; a committed delete has no automatic down migration or record-restore RPC. Before production, rehearse record-level reconstruction from audit `before_rows` or a point-in-time restore into a separate database. Never run `pg_restore --clean` over a live database with later writes.
6. After you explicitly approve production activation, add a separately reviewed production mode/target gate bound to the verified production project and exact API URL. Build with production mode and both delete flags disabled by default; enable them only in the approved release configuration. Do not reuse the staging flag or bypass the target gate.
7. Deploy only the tested implementation and reviewed migrations. Sign in as an active linked Super Admin; verify an ordinary/disabled/unlinked user cannot delete. Perform a canary using uniquely named disposable records in a dedicated scope; verify selected delete, exact-phrase Delete All, dependency rejection, audit ID, and immediate UI refresh. Remove only those disposable records.
8. Retain the full backup, migration output, canary audit IDs, and verification evidence. Stop immediately on any target mismatch, dependency anomaly, missing backup, or unexpected deletion count.

## Activation and post-deploy canary

After approval and successful preflight/backup/rehearsal:

1. Apply only the reviewed missing migration(s) to the verified staging DB and confirm the registered versions and post-migration security checks.
2. Deploy the staging build with the settings above; do not enable production flags.
3. Sign in as an active linked Super Admin. Confirm ordinary, disabled, anonymous, and unlinked identities cannot delete.
4. Create uniquely named disposable rows in a dedicated test destination. Verify Edit is not required for deletion, Delete Selected and typed Delete All operate through the RPC, affected quotation/itinerary/routing/Portal references block the whole request, and the audit backup records the actor and original rows.
5. Confirm the UI refreshes its rows/counts and displays the RPC audit ID. Remove only those disposable rows through the tested flow or restore the isolated clone; never automatically delete pre-existing data.
6. Keep the backup and audit evidence. The repository has rollback-only transaction tests, but no deployed delete migration or record-level restore RPC yet. Migration failures before COMMIT roll back transactionally; after a committed deletion, recovery requires a reviewed restore from `before_rows`/audit or a planned full database restore. Do not blindly restore a full backup over a database with subsequent writes.

## One-time cleanup preview — read-only, no deletion performed

Target supplied by the owner: `82.112.234.99` / `enchanting-crm-staging-db` / `crm_migration_test` (container image `public.ecr.aws/supabase/postgres:17.11.0.002`, volume `enchanting-crm-staging-pgdata`). `current_database()` confirmed `crm_migration_test`; the owner identifies it as LIVE, while the container/database naming is staging/test. Resolve this label mismatch before execution.

Counts below are a point-in-time preflight. `Candidate` means the row had no matching quotation/review/routing/Portal/other-protected-data reference under the checked recursive-JSON scan; tours additionally exclude tour-code history/alias blockers. These are not an execution authorization. The deployed target has no cleanup RPC/audit table, so final counts must be revalidated by the authenticated operation after the migrations are reviewed and installed.

| Data set | Current rows | Blocked/protected | Candidate for cleanup |
| --- | ---: | ---: | ---: |
| Destination tours (relational + master mirror) | 185 | 43 | 142 |
| Entrance fee records (master JSON) | 185 | 27 | 158 |
| Guide records/rates (master JSON) | 185 | 27 | 158 |
| Activities (master JSON) | 33 | 13 | 20 |
| Activity pricing slabs within those activities | 301 | 135 (on blocked activities) | 166 |
| Destination cities (relational + master mirror) | 43 | 20 protected by linked protected refs/blocked dependent records | 23 |
| Entrance city lookup entries for candidate cities | 43 total | 20 retained | 23 |
| Guide city lookup entries for candidate cities | 43 total | 20 retained | 23 |
| Activity destination lookup entries for candidate cities | 43 total | 20 retained | 23 |

The 43 tour blockers include one tour with a Tour Code audit row and one with a Tour Code alias row; these may refer to the same tour. City blocker counts overlap and must not be added: 19 city IDs/names occur in protected data, 14 cities contain blocked tours, 6 contain blocked activities, and 0 destination-city IDs match actual Hotel `city_id` values. After all those checks, 23 destination-city IDs are candidates. Of those, 34 total destination-city IDs also occur in the separate legacy Hotel `cities` catalog; that catalog is kept intact, and no existing Hotel row refers to a destination-city ID. The 23 proposed removals affect only the separate `destination_cities` relation/master arrays and matching target-module lookup entries—not `cities` or Hotel rows.

Protected data confirmed and excluded from cleanup: 19 Hotel master records; 51 legacy Hotel `cities`; 20 room categories; 41 rate plans; 19 brochure Hotel rates; 19 restaurant rows; 4 miscellaneous items; 16 travel options. The Hotel records' five distinct `city_id` values resolve in the legacy `cities` array, not `destination_cities`; preserve these arrays and every Hotel/room/rate record unchanged. Relational hotel tables are empty in this target, while Hotel master data are in `app_master_state`.

Protected-Hotel baseline from `app_master_state` for post-cleanup equality checks (counts + SHA-256 of each JSONB array): `cities` 51 / `550ebc81818be454dff41698b67d21aba657ad1d3070801a687bcf9d57f8b35a`; `hotels` 19 / `c9e6523372b45166cce1df97d5c7aaf9f6a047a2cf8a19b0ace63b24d9b39f6b`; `room_categories` 20 / `82088f86fc3dd0b4998a32d58bb1a0bc7435f543fb645a128edbbc7caf61bb73`; `rate_plans` 41 / `9f664a81496a58a5099257eaee6d5eae6898e1c141757410f74bb4ff082fe66c`; `brochure_hotel_rates` 19 / `cb09941e1fbcdc26b3a6cf802682e0587a1f7b9fbc6ea9ce092d19c90eed4626`. Relational `hotel_cities`, `hotels`, `hotel_rooms`, and `hotel_rates` each have 0 rows.

Additional execution blockers: the nine migration versions listed above are absent from the ledger; bulk-delete RPC/dependency functions/audit tables are absent; `is_linked_super_admin()` currently grants `anon` EXECUTE; and there is no city-cleanup RPC/audit contract. Do not substitute direct SQL deletes or city DELETE (which cascades to tours). Before any cleanup, provide an audited authenticated Super Admin RPC for the 23 candidate destination cities and their associated lookup rows, remove the unnecessary anonymous helper grant, and retest against a disposable restore. No existing business records have been deleted or modified.
