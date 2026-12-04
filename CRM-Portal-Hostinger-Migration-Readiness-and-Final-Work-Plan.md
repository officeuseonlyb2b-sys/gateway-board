# CRM Portal Hostinger Migration Readiness and Final Work Plan

## Local execution record

Date: 21 November 2026 (Asia/Kolkata). No hosted access, VPS change, deployment, merge, push, credential rotation, or data migration was performed.

| Worktree | Commit | State |
| --- | --- | --- |
| `gateway-board` | `5b7e6da5787dc45cd6e10c10120ba60fd37f5965` | Intended integration source. `src/routeTree.gen.ts` was already modified before this execution. |
| `gateway-board-phase1a-feasibility` | `8852f25ab9edc5f8b5f56d715840c9a722c6f0ba` | The integration commit descends from this base. Its Phase 1B/1C material is uncommitted and needs selective review before transplant. |

### Compatibility correction

Added `supabase/migrations/20261121123000_app_master_state_compatibility_guard.sql`. It is additive: no row or JSON payload is rewritten or deleted. Restrictive RLS permits linked costing readers to read and linked Super Admins to mutate. The existing routing-registry implementation and all rows remain unchanged.

### Verified local source results

| Check | Result |
| --- | --- |
| `npm.cmd run test:brochure-rate-excel` | PASS: workbook round-trip, stable IDs, dynamic periods, de-duplication, conflict protection, legacy no-op, form and costing readback. |
| `npm.cmd run test:brochure-routings` | PASS: canonical routing selection, workbook reconciliation, routing isolation, option/occupancy pricing and exact published lookup. |
| Vite client build | PASS: 3,084 modules transformed. |

### Local Option B runtime re-verification

On 21 November 2026 the supplied Docker executable was found at the expected
absolute path. Its client is version 29.9.3, but the execution identity is
denied access to `npipe:////./pipe/docker_engine` and to the Acer Docker
configuration file. This indicates an access-boundary failure for this
sandbox identity, not evidence that Docker Desktop is stopped.

The existing isolated services are nevertheless live at their supplied
loopback bindings: `http://127.0.0.1:18000` returned expected unauthenticated
HTTP 401 responses and `http://127.0.0.1:19001` returned expected POST-only
HTTP 405. No hosted URL was contacted.

The latest CRM source is running separately at `http://127.0.0.1:8083` with
in-memory `VITE_SUPABASE_URL=http://127.0.0.1:18000`, its existing Option B
anonymous key, and publication boundary `http://127.0.0.1:19001`. A Chrome
browser preflight showed the configured employee sign-in form. Request
capture found no remote Supabase traffic; the only non-loopback request was
Google Fonts.

### Authenticated browser workflow

The original `8081` Vite server is unconfigured. The independently started
`8083` server is verified local-only as described above. The synthetic
credentials are Windows Credential Manager entries owned by the Acer
interactive account. This sandbox identity cannot read or enumerate them,
and the evidence explicitly forbids password rotation or replacement.

No authenticated request or synthetic employee login was sent. There is no
fabricated evidence for Save, Excel Upload, Submit, Pricing Approval, Super
Admin Publish, or Customer Portal.

### Remaining blockers

1. Run the remaining local database migration through the Acer interactive
   account or grant this execution identity access to the existing Docker
   named pipe. The exact migration is
   `supabase/migrations/20261121123000_app_master_state_compatibility_guard.sql`.
   The database apply was not attempted after the available local Node runtime
   was confirmed to have no `pg` client library.
2. Run the browser workflow under the Acer interactive account so the existing
   Credential Manager entries can be read without rotating, copying, or
   exposing passwords.
3. Selectively review and transplant the secured reference worktree's
   uncommitted Phase 1B/1C corrections; they were not blindly copied over
   newer CRM functionality.
4. `npm.cmd run test:portal-publication` is blocked by Node 24
   `uv_os_get_passwd ... ENOMEM`. Nitro tracing is blocked by sandbox
   `EPERM readlink C:\\Users\\Acer`; the Vite client build completed.

### Acer-account execution helper

The browser and local migration handoff is
`scripts/Invoke-OptionB-AppMasterCompatibility.ps1`. It is intentionally
limited to the existing named Option B database container and loopback gateway.
It verifies Credential Manager entry presence without reading secrets, refuses
hosted/non-loopback configuration, performs read-only checks first, applies
only the additive migration, and writes a sanitized local result suitable for
the subsequent browser workflow. Its script-relative migration and result
paths are initialized after parameter binding for Windows PowerShell 5.1;
they do not depend on `$PSScriptRoot` during `param()` evaluation.

The runtime uses `SUPABASE_PUBLIC_URL` at the gateway root and
`API_EXTERNAL_URL` at `/auth/v1`. The helper validates those distinct required
paths, the HTTP loopback host and port 18000, no URI credentials/query/fragment,
and the Compose loopback bindings. Use `-PreflightOnly` for the no-mutation
Docker/database/credential/read-only schema gate before the migration run.

If the legacy local runtime lacks `public.app_master_state`, preflight returns
the sanitized `RESULT=BLOCKED` missing-schema state without querying that
relation. The guarded additive migration securely bootstraps the table,
timestamp trigger, narrow permissive policies, and restrictive authorization
guards in one transaction; it never imports the original broad authenticated
write policies. Afterward the helper separately verifies RLS, all eight
guard/authorized policies, existing master-state rows, and active linked
Super Admin/Pricing Approver records.

The helper normalizes native `psql` output into exactly one string record
before field parsing, which avoids Windows PowerShell's scalar/character
indexing behavior. Internal parser self-tests cover missing-table, empty-table,
populated-table, empty-output, and unexpected multi-row output. The prior
failure occurred before migration invocation; the observed missing relation
therefore confirms that attempt did not commit the guarded migration.

### Consolidated compatibility assessment

The Option B database predates the CRM master-state and routing authorization
prerequisites: `public.app_master_state` and the two employee-link helper
functions were absent at read-only inspection. The current CRM source contains
the original master-state migration, the costing-master access migration, and
the verified routing prerequisite definition. The secured reference worktree
also contains uncommitted Phase 1B employee-guard/capability/audit migrations
and the Phase 1C publication/security migration sequence; these are not yet
part of the current workspace and cannot safely be claimed as integrated.

The consolidated guarded migration now validates the existing
`public.crm_employees(id text, data jsonb)` contract, creates or repairs only
the two narrow authorization helpers, bootstraps `app_master_state` if absent,
and applies restrictive RLS controls atomically. It does not import legacy
broad authenticated policies, create employee accounts, or synthesize/replace
costing data. Post-checks require existing master rows and active linked
Super Admin/Pricing Approver records before the browser workflow is eligible.

### Current execution boundary

No sanitized result artifact was produced by the Acer interactive execution.
The observed `psql` parsing failure happened after a command was invoked, so
the commit state cannot be inferred safely from console text: the migration
itself has one `BEGIN`/`COMMIT` transaction, but only a read-only catalog query
against the live Option B database can establish whether it committed or
rolled back. The current sandbox identity is denied Docker's local named pipe
and cannot access a PostgreSQL client/runtime, so it cannot perform that
inspection or authenticated browser workflow. No further helper execution is
requested from this environment.

Preferred future architecture remains Hostinger KVM 4 + EasyPanel + self-hosted Supabase + DigitalOcean Spaces. This record authorizes no change to it.
