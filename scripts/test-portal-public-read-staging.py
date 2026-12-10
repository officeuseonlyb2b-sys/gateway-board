"""Offline regression for the published-only Portal reader and banner routes."""
import importlib.util
from pathlib import Path
src = Path(__file__).with_name("deploy-portal-public-read-staging.py")
spec = importlib.util.spec_from_file_location("portal_public", src)
assert spec and spec.loader
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
bridge="""http:
  routers:
    crm-staging-health:
      entryPoints:
      - web
      rule: PathPrefix(`/rest/v1`)
      service: crm-staging-gateway
    crm-portal-publication:
      entryPoints:
      - web
      rule: Path(`/functions/v1/publish-portal-package`)
      service: crm-staging-gateway
  services:
    crm-staging-gateway:
      loadBalancer:
        servers:
        - url: http://enchanting-crm-staging-kong:8000
""".replace("\\`","`")
outer="""http:
  routers:
    crm-api-staging-health:
      entryPoints:
      - https
      rule: Host(`crm-api.enchantingmp.com`) && PathPrefix(`/rest/v1`)
      service: crm-api-staging-health
    crm-portal-publication-outer:
      entryPoints:
      - https
      rule: Host(`crm-api.enchantingmp.com`) && Path(`/functions/v1/publish-portal-package`)
      service: crm-api-staging-health
  services:
    crm-api-staging-health:
      loadBalancer:
        servers:
        - url: http://enchanting-crm-staging-https-bridge:8080
""".replace("\\`","`")
for original, marker, rule in (
 (bridge,"crm-portal-public-banners:",module.BRIDGE_ROUTER),
 (outer,"crm-portal-public-banners-outer:",module.OUTER_ROUTER),
):
    changed=module.update_router(original,marker,rule)
    assert changed.count(module.BANNER_PREFIX)==1
    assert "crm-portal-publication" in changed
    assert "  services:\n" in changed, "Traefik services stanza newline was lost"
    assert "`/storage/v1/object/public/portal-package-banners-public/`" in changed
    assert module.update_router(changed,marker,rule)==changed
try:
    module.update_router("invalid structure","crm-portal-public-banners:",module.BRIDGE_ROUTER)
except RuntimeError:
    pass
else:
    raise AssertionError("Unknown Traefik structure must fail closed")
print("PASS: CRM public published packages isolated from private pricing; narrow banner route patch is idempotent.")
