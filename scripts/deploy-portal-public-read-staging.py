#!/usr/bin/env python3
"""Staging-only CRM Portal public read + narrow public banner routing.
Run as root with the corresponding SQL file from the same reviewed branch.
Never touches the live DB or restarts the outer Easypanel Traefik service.
"""
from pathlib import Path
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import time

DB = "crm_migration_test"
DB_ROLE = "supabase_admin"
DB_CONTAINER = "enchanting-crm-staging-db"
BRIDGE_CONTAINER = "enchanting-crm-staging-https-bridge"
BRIDGE = Path("/opt/enchanting-crm-staging/https-bridge/bridge.yml")
OUTER = Path("/etc/easypanel/traefik/config/crm-api-staging.yaml")
BANNER_PREFIX = "/storage/v1/object/public/portal-package-banners-public/"
BRIDGE_ROUTER = """    crm-portal-public-banners:
      entryPoints:
      - web
      rule: PathPrefix(\`/storage/v1/object/public/portal-package-banners-public/\`)
      service: crm-staging-gateway
      priority: 250
"""
OUTER_ROUTER = """    crm-portal-public-banners-outer:
      entryPoints:
      - https
      rule: Host(\`crm-api.enchantingmp.com\`) && PathPrefix(\`/storage/v1/object/public/portal-package-banners-public/\`)
      service: crm-api-staging-health
      tls:
        certResolver: letsencrypt
      priority: 250
"""

def sh(args, *, input=None, timeout=60):
    process = subprocess.run(args, input=input, text=True, timeout=timeout,
      stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if process.returncode:
        raise RuntimeError((process.stderr or process.stdout)[-1100:])
    return process.stdout.strip()

def migrate(sql):
    return sh(["docker","exec","-i",DB_CONTAINER,"psql","-X","-v",
      "ON_ERROR_STOP=1","-U",DB_ROLE,"-d",DB],input=sql,timeout=90)

def db(sql, role=DB_ROLE):
    return sh(["docker","exec",DB_CONTAINER,"psql","-X","-v",
      "ON_ERROR_STOP=1","-U",role,"-d",DB,"-At","-c",sql])

def update_router(text, marker, block):
    if marker in text:
        # Already-installed route must be for the same narrow public prefix.
        if text.count(marker) != 1 or text.count(BANNER_PREFIX) != 1:
            raise RuntimeError("STOP: Existing public-media router requires manual review")
        return text
    anchor = re.compile(r"(?m)^  services:\s*$")
    if len(anchor.findall(text)) != 1:
        raise RuntimeError("STOP: Unexpected Traefik router/service structure")
    return anchor.sub(block + "  services:",text,count=1)

def validate():
    containers=json.loads(sh(["docker","inspect",BRIDGE_CONTAINER]))
    details=containers[0]
    if details["State"]["Status"]!="running" or not any(
      m.get("Source")==str(BRIDGE) and m.get("Destination")=="/etc/traefik/bridge.yml"
      for m in details.get("Mounts",[])):
        raise RuntimeError("STOP: staging bridge mount or status differs from reviewed setup")
    for f in (BRIDGE,OUTER):
        if not f.is_file() or f.is_symlink():
            raise RuntimeError("STOP: missing expected staging routing config: "+str(f))
    if db("SELECT current_database()") != DB:
        raise RuntimeError("STOP: wrong staging database")
    owner=db("""SELECT CASE WHEN current_user='supabase_admin'
      AND pg_get_userbyid((SELECT datdba FROM pg_database WHERE datname=current_database()))='supabase_admin'
      AND has_schema_privilege(current_user,'public','CREATE')
      AND has_table_privilege(current_user,'storage.buckets','INSERT')
      THEN 'PASS' ELSE 'STOP' END""")
    if owner!="PASS":
        raise RuntimeError("STOP: current migration role cannot safely update staging public/Storage schema")
    required=db("""SELECT CASE WHEN
      to_regclass('public.portal_packages') IS NOT NULL
      AND to_regclass('public.portal_package_prices') IS NOT NULL
      AND to_regclass('storage.buckets') IS NOT NULL
      THEN 'PASS' ELSE 'STOP' END""")
    if required!="PASS":
        raise RuntimeError("STOP: required public package schema is missing")
    bridge=BRIDGE.read_text()
    outer=OUTER.read_text()
    if "crm-portal-publication:" not in bridge or "crm-portal-publication-outer:" not in outer:
        raise RuntimeError("STOP: existing portal routes are not present")
    changed = {
      BRIDGE: update_router(bridge,"crm-portal-public-banners:",BRIDGE_ROUTER),
      OUTER: update_router(outer,"crm-portal-public-banners-outer:",OUTER_ROUTER),
    }
    if changed[BRIDGE].count(BANNER_PREFIX)!=1 or changed[OUTER].count(BANNER_PREFIX)!=1:
        raise RuntimeError("STOP: media router not unique")
    return {BRIDGE:bridge,OUTER:outer},changed

def main():
    if os.geteuid()!=0 or len(sys.argv)!=2:
        raise RuntimeError("Run as root: python3 script.py /path/to/staging-bundle")
    migration=Path(sys.argv[1]).resolve()/"staging-only-migrations/20261209150000_portal_public_read_boundary.sql"
    if not migration.is_file() or migration.is_symlink():
        raise RuntimeError("STOP: migration SQL file missing")
    sql=migration.read_text()
    if "portal_published_payload_anon_read" not in sql or "crm_migration_test" not in sql:
        raise RuntimeError("STOP: unexpected public read migration")
    original,proposed=validate()
    print("PASS: Staging DB owner, portal tables, bridge mounts and narrow routes checked.")
    if os.getenv("CRM_PORTAL_PUBLIC_READ_PREFLIGHT_ONLY")=="1":
        print("PASS: READ-ONLY Portal migration preflight, no changes made.")
        return
    migrate(sql)
    check=db("""SELECT CASE WHEN
      EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public'
        AND tablename='portal_packages' AND policyname='portal_published_payload_anon_read')
      AND has_column_privilege('anon','public.portal_packages','public_payload','SELECT')
      AND NOT has_column_privilege('anon','public.portal_packages','approved_snapshot_id','SELECT')
      AND EXISTS(SELECT 1 FROM storage.buckets WHERE id='portal-package-banners-public' AND public)
      THEN 'PASS' ELSE 'STOP' END""")
    if check!="PASS":
        raise RuntimeError("STOP: public-only visibility verification failed")
    print("PASS: Published-only anonymous portal catalogue access and banner bucket installed.")
    stamp=datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")
    changed=[]
    try:
        for target,content in proposed.items():
            if original[target]==content: continue
            shutil.copy2(target,str(target)+".before-public-portal-"+stamp+".bak")
            # Same inode: existing bridge has single-file bind mount.
            target.write_text(content)
            changed.append(target)
        if changed:
            sh(["docker","restart",BRIDGE_CONTAINER],timeout=60)
            time.sleep(2)
        # Basic route probe; a nonexistent object may legitimately return 404,
        # but it must reach Kong/Storage rather than Traefik's default 404.
        probe=sh(["curl","-sS","-i","--max-time","15",
          "https://crm-api.enchantingmp.com"+BANNER_PREFIX+"__test_missing__.jpg"],timeout=25)
        first=probe.lower().split("\r\n\r\n")[0]
        if "kong" not in first and "x-kong" not in first and "via:" not in first:
            raise RuntimeError("Public banner GET did not reach staging Kong")
        print("PASS: Narrow public banner GET is routed via staging Kong.")
    except Exception:
        for target in reversed(changed): target.write_text(original[target])
        if changed:
            try: sh(["docker","restart",BRIDGE_CONTAINER],timeout=60)
            except Exception as e: print("WARNING: staging bridge rollback restart failed",e,file=sys.stderr)
        raise
    print("PASS: Staging public Portal data contract deployed; no production DB changes.")

if __name__=="__main__":
    try:main()
    except Exception as exc:
        print("FAIL:",exc,file=sys.stderr)
        sys.exit(1)
