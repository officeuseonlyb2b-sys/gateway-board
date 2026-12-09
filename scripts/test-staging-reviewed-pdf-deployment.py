"""Offline safety checks for the staging-only reviewed PDF deployment script."""
import importlib.util
from pathlib import Path

source = Path(__file__).with_name("deploy-reviewed-pdf-brochure-staging.py")
spec = importlib.util.spec_from_file_location("crm_pdf_staging_deploy", source)
assert spec and spec.loader
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

main = '''const allowedFunctions = new Set([
  "persist-brochure-version",
  "publish-portal-package",
]);'''
bridge = '''http:
  routers:
    crm-staging-health:
      entryPoints:
      - web
      rule: PathPrefix(`/auth/v1`) || Path(`/functions/v1/employee-login`)
      service: crm-staging-gateway
    crm-portal-publication:
      entryPoints:
      - web
      rule: Path(`/functions/v1/persist-brochure-version`) || Path(`/functions/v1/submit-portal-brochure-snapshot`)
        || Path(`/functions/v1/get-portal-brochure-snapshot`) || Path(`/functions/v1/approve-portal-brochure-snapshot`)
        || Path(`/functions/v1/list-portal-brochure-approval-queue`) || Path(`/functions/v1/publish-portal-package`)
        || Path(`/functions/v1/portal-public-packages`) || Path(`/functions/v1/portal-price-options`)
        || Path(`/functions/v1/portal-price-lookup`)
        || Path(`/functions/v1/upload-reviewed-brochure-pdf`)
      service: crm-staging-gateway
      priority: 200
  services:
    crm-staging-gateway:
      loadBalancer:
        servers:
        - url: http://enchanting-crm-staging-kong:8000
'''
outer = '''http:
  routers:
    crm-api-staging-health:
      entryPoints:
      - https
      rule: Host(`crm-api.enchantingmp.com`) && PathPrefix(`/rest/v1`)
      service: crm-api-staging-health
    crm-portal-publication-outer:
      entryPoints:
      - https
      rule: Host(`crm-api.enchantingmp.com`) && (Path(`/functions/v1/persist-brochure-version`)
        || Path(`/functions/v1/submit-portal-brochure-snapshot`) || Path(`/functions/v1/get-portal-brochure-snapshot`)
        || Path(`/functions/v1/approve-portal-brochure-snapshot`) || Path(`/functions/v1/list-portal-brochure-approval-queue`)
        || Path(`/functions/v1/publish-portal-package`) || Path(`/functions/v1/portal-public-packages`)
        || Path(`/functions/v1/portal-price-options`) || Path(`/functions/v1/portal-price-lookup`)
          || Path(`/functions/v1/upload-reviewed-brochure-pdf`))
      service: crm-api-staging-health
      tls:
        certResolver: letsencrypt
      middlewares:
      - crm-staging-cors
      priority: 200
  services:
    crm-api-staging-health:
      loadBalancer:
        servers:
        - url: http://enchanting-crm-staging-https-bridge:8080
'''
for original, patch in (
    (main, module.updated_main),
    (bridge, module.updated_bridge),
    (outer, module.updated_outer),
):
    changed = patch(original)
    assert changed.count(module.NEW_FN) == 1
    assert "persist-brochure-version" in changed
    assert "upload-reviewed-brochure-pdf" in changed or patch == module.updated_main
    assert patch(changed) == changed, "Installer must be idempotent"

assert "|| Path(`/functions/v1/persist-reviewed-pdf-brochure`)" in module.updated_bridge(bridge)
assert "|| Path(`/functions/v1/persist-reviewed-pdf-brochure`))" in module.updated_outer(outer)
try:
    module.updated_bridge("wrong-config")
except RuntimeError:
    pass
else:
    raise AssertionError("Unexpected bridge router should refuse the edit")
# Only the existing staging database owner may perform the additive migration.
# Assert that the deploy helper uses the verified owner role, not local postgres.
assert module.MIGRATION_ROLE == "supabase_admin"
seen = []
original_command = module.command
try:
    module.command = lambda args, **kw: seen.append(args) or "READY"
    assert module.db("SELECT 1;",module.MIGRATION_ROLE) == "READY"
finally:
    module.command = original_command
assert seen and seen[0][seen[0].index("-U")+1] == "supabase_admin"
assert seen[0][seen[0].index("-d")+1] == "crm_migration_test"

print("PASS: Staging reviewed-PDF function allowlist and both API routes; idempotence, exact-match guards.")
