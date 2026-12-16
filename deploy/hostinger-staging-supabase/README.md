# Isolated Hostinger staging database test

This bundle starts only a database container for restore and migration tests. It
does not start the CRM application, Kong, Auth, Storage, Realtime, Studio, or
Edge Functions, and it publishes no database port. The existing Docker network
and volume named in `compose.yaml` are external resources; Compose must never
create, rename, prune, or remove them.

## Required inputs before any start

1. Confirm `enchanting-crm-staging-net` is an **internal** network and is not
   attached to production containers.
2. Confirm `enchanting-crm-staging-pgdata` is dedicated to this test and is not
   a production volume. It must be empty for first initialization. PostgreSQL
   entrypoint initialization scripts do not rerun after a data directory exists.
3. Confirm `/opt/enchanting-crm-staging/db/staging_pg_password` exists, is a
   regular file readable only by the staging deployment operator, and differs
   from every production database password. The Compose file mounts it read-only
   and uses only `POSTGRES_PASSWORD_FILE`.
4. Generate a new staging-only JWT secret and provide it only through the
   protected deployment environment as `STAGING_JWT_SECRET`. Do not use a
   production JWT secret or commit it to `.env`.
5. Set `STAGING_JWT_EXP` to a positive integer number of seconds. The Compose
   file passes it as `JWT_EXP`. In the matching self-hosted Supabase layout,
   the separately mounted `jwt.sql` consumes this value to initialize the
   database JWT-expiry setting. It is configuration, not a signing secret;
   nevertheless select it independently for staging.
6. Use the image's built-in initialization tree. This Compose file deliberately
   does **not** mount `/docker-entrypoint-initdb.d`, because doing so would hide
   the image-provided `init-scripts/` and `migrations/` directories.
7. Before adding any override, obtain the exact production compose mount map or
   an equivalent audited record of source file, in-container destination, and
   order for each custom file: `roles.sql`, `jwt.sql`, `webhooks.sql`,
   `_supabase.sql`, `realtime.sql`, `pooler.sql`, and `logs.sql`. Create a new
   staging-specific counterpart for only the files that are actually required.
   Mount each regular file read-only at its verified destination; never mount a
   parent directory over the image initialization tree.

This repository intentionally does not contain six of those SQL contracts. Do
not substitute hand-written role, Auth, pooler, Realtime, webhook, log, or
extension SQL. Their dependencies and initialization order are release- and
deployment-specific.

The included `init-overrides/jwt.sql` is the environment-driven self-hosted JWT
template, mounted read-only at the standard `init-scripts/99-jwt.sql` target.
It sets `app.settings.jwt_secret` and `app.settings.jwt_exp` from `JWT_SECRET`
and `JWT_EXP`; no secret is stored in the file. The actual production mount map
remains authoritative and must be compared before use.

## Read-only preflight checks

Before starting, an operator should record the following without changing Docker
state:

- Docker network inspect: name, `Internal=true`, and attached containers.
- Docker volume inspect: exact name and mount point; verify it is not production.
- Password-file owner/mode and that it is not a symlink to a production path.
- Image digest for `supabase/postgres:15.8.1.085` and the production Postgres
  major version.
- Confirmation from the exact image entrypoint that `POSTGRES_PASSWORD_FILE`
  is expanded before its Supabase migration runner reads credentials. The
  upstream Postgres entrypoint expands it into `POSTGRES_PASSWORD` before
  initdb and init scripts. However, Supabase's migration runner uses libpq
  `PGPASSWORD`; this file intentionally does not synthesize that environment
  variable from the password file without an approved entrypoint wrapper or
  other secret-safe mechanism.
- Confirmation that the exact image's `jwt.sql` consumes `JWT_EXP` and that the
  selected `STAGING_JWT_EXP` is accepted as an integer number of seconds.
- In-image initialization-tree manifest and checksums for
  `supabase/postgres:15.8.1.085`.
- The production custom-file mount map, including the exact destinations and
  ordering relative to built-in scripts. Inspect this as configuration only;
  do not copy its contents, secrets, password hashes, or JWT values.
- Each proposed staging override's diff against its source contract, confirming
  it contains no production secret, data, role password hash, or host-specific
  configuration.
- Backup manifest from `pg_restore -l`; determine whether it includes `auth`,
  `storage`, `realtime`, `extensions`, ACLs, ownership, publications, and
  migration history.
- Availability of matching global role definitions. A custom-format database
  dump normally does not include roles or role memberships.

## Test procedure

1. Copy this folder to the staging host or use an equivalent reviewed deployment
   artifact. Keep the actual JWT secret outside the repository.
2. Render the Compose configuration and manually verify all bind mounts, volume,
   network, and image digest target staging resources only.
3. Initialize the empty staging volume using this database-only stack. Confirm
   the health check passes and inspect the staging database identity before any
   restore.
4. Restore only to the verified staging database. If the backup includes
   Supabase-owned schemas or `auth.users`, restore it only against the matched
   Supabase bootstrap version and after required roles exist.
5. Inspect migration history. Apply only unapplied CRM migrations in filename
   order: the original 25 followed by the four `202611221*.sql` migrations.
   Never run all migrations blindly against a restore that already records them.
6. Run the read-only repository validation SQL at
   `supabase/validation/20261122_production_schema_validation.sql`, then run
   authorization smoke tests using staging-only users.
7. Preserve restore logs, schema/policy inventories, migration output, and test
   evidence. Do not expose this database through a host port or reverse proxy.

## Explicitly out of scope / missing prerequisites

- The audited destination and execution order of all seven production custom
  initialization SQL files. The file names alone are insufficient to recreate
  them safely.
- Staging-specific, reviewed equivalents for any of those scripts that are
  required after the built-in image initialization is evaluated.
- A matching roles/globals export if the backup references non-default roles.
- A staging-only mechanism to run Auth, Realtime, Storage, Kong, or Edge
  Functions. Add those only after obtaining the exact matching self-hosted
  Supabase configuration and separate non-production secrets.
- Storage bucket and policy setup for portal banner publishing.
- Production data seeding and initial linked Super Admin provisioning.

Do not use `docker compose down -v`, `docker volume rm`, Docker prune commands,
or a restore command with `--clean` until the target database/container identity
has been verified as staging.
