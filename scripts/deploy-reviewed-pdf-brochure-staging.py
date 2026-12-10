#!/usr/bin/env python3
"""Staging-only, backup-protected deployment of reviewed CRM PDF pricing.
Run as root on the staging VPS using the three files from the SAME Git branch.
Does not touch production DB, change secrets, or restart outer Easypanel Traefik.
"""
from __future__ import annotations
import datetime
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

BASE = Path("/opt/enchanting-crm-staging")
FUNCTIONS = BASE / "edge-functions/functions"
MAIN = FUNCTIONS / "main/index.ts"
TARGET = FUNCTIONS / "persist-reviewed-pdf-brochure/index.ts"
BRIDGE = BASE / "https-bridge/bridge.yml"
OUTER = Path("/etc/easypanel/traefik/config/crm-api-staging.yaml")
DB = "crm_migration_test"
MIGRATION_ROLE = "supabase_admin"  # actual staging database/schema/table owner
NEW_FN = "persist-reviewed-pdf-brochure"
PATH_RULE = "Path(`/functions/v1/persist-reviewed-pdf-brochure`)"
DB_CONTAINER = "enchanting-crm-staging-db"
EDGE_CONTAINER = "enchanting-crm-staging-functions"
BRIDGE_CONTAINER = "enchanting-crm-staging-https-bridge"
STORAGE_CONTAINER = "enchanting-crm-staging-storage"

def command(args: list[str], *, input: str | None = None, timeout: int = 75) -> str:
    result = subprocess.run(args, input=input, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"{args[0]} command failed ({result.returncode}): "
                           + (result.stderr or result.stdout)[-1100:])
    return result.stdout.strip()

def db(sql: str, role: str = "postgres") -> str:
    return command(["docker", "exec", DB_CONTAINER, "psql", "-X", "-v",
                    "ON_ERROR_STOP=1", "-U", role, "-d", DB,
                    "-At", "-c", sql])

def assert_staging_container(name: str, expected_mount: str, source: Path) -> None:
    raw = command(["docker", "inspect", name])
    info = json.loads(raw)[0]
    if info["State"]["Status"] != "running":
        raise RuntimeError(f"{name} is not running")
    mounts = info.get("Mounts", [])
    if not any(m.get("Source") == str(source) and m.get("Destination") == expected_mount
               for m in mounts):
        raise RuntimeError(f"{name} mount mismatch: refusing to touch shared infrastructure")

def configured(text: str, anchor: str, expected_count: int = 1) -> None:
    if text.count(anchor) != expected_count:
        raise RuntimeError(f"Routing anchor mismatch: {anchor} (found {text.count(anchor)})")

def updated_main(text: str) -> str:
    if NEW_FN in text: return text
    if not re.search(r"\ballowedFunctions\s*=\s*new Set\s*\(\s*\[", text):
        raise RuntimeError("Edge main is not the expected allowlisted router")
    m = re.search(r'(?m)^([ \t]*)(["\x27])persist-brochure-version\2\s*,[ \t]*$', text)
    if not m: raise RuntimeError("Existing persist-brochure-version allowlist entry missing")
    return text[:m.end()] + "\n" + m.group(1) + '"' + NEW_FN + '",' + text[m.end():]

def publication_router(text: str, name: str, service: str) -> tuple[int,int,str]:
    """Locate only the named router in either actual (4-space) Traefik YAML
    or the older indentation variant; never match an unrelated router."""
    header = re.search(r"(?m)^[ \t]+"
        + re.escape(name) + r":[ \t]*$", text)
    if not header:
        raise RuntimeError(f"Expected {name} router not found in staging configuration")
    service_pattern = r"(?m)^[ \t]+service:[ \t]*" + re.escape(service) + r"[ \t]*$"
    closing = re.search(service_pattern, text[header.end():])
    if not closing:
        raise RuntimeError(f"Expected {name} service {service} not found")
    start = header.start()
    end = header.end() + closing.start()
    block = text[start:end]
    # Stop if another sibling router section starts before this service.
    indentation = header.group(0)[:header.group(0).index(name)]
    sibling = r"(?m)^" + re.escape(indentation) + r"[a-z][a-z0-9-]+:[ \t]*$"
    if re.search(sibling, block[header.end()-start:]):
        raise RuntimeError(f"Unexpected router nesting for {name}")
    return start, end, block

def updated_bridge(text: str) -> str:
    start,end,block=publication_router(text,"crm-portal-publication","crm-staging-gateway")
    if PATH_RULE in block: return text
    old = "Path(`/functions/v1/upload-reviewed-brochure-pdf`)"
    configured(block, old)
    # Maintain the existing continuation indentation from the real bridge.
    previous = re.search(r"(?m)^([ \t]*)\|\|[ \t]*"
                         + re.escape(old) + r"[ \t]*$", block)
    if not previous:
        raise RuntimeError("The PDF upload route is not a standalone bridge rule line")
    newline = previous.group(1) + "|| " + PATH_RULE
    after = block[:previous.end()] + "\n" + newline + block[previous.end():]
    return text[:start] + after + text[end:]

def updated_outer(text: str) -> str:
    start,end,block=publication_router(text,"crm-portal-publication-outer","crm-api-staging-health")
    if PATH_RULE in block: return text
    old = "Path(`/functions/v1/upload-reviewed-brochure-pdf`))"
    configured(block, old)
    after = block.replace(old, "Path(`/functions/v1/upload-reviewed-brochure-pdf`) || " + PATH_RULE + ")")
    return text[:start] + after + text[end:]

def run_smoke() -> None:
    endpoint = "https://crm-api.enchantingmp.com/functions/v1/" + NEW_FN
    result = command(["curl", "-sS", "-i", "--max-time", "20", "-X", "OPTIONS", endpoint,
                      "-H", "Origin: http://localhost:5173",
                      "-H", "Access-Control-Request-Method: POST",
                      "-H", "Access-Control-Request-Headers: authorization,apikey,x-client-info,content-type"],
                     timeout=30)
    head = result.split("\r\n\r\n")[0].lower()
    if not re.search(r"http/(?:2|1\.\d)\s+200\b", head) or \
       "access-control-allow-origin: http://localhost:5173" not in head:
        raise RuntimeError("Public PDF pricing preflight is not HTTP 200 with localhost CORS")
    def code(url: str) -> str:
        return command(["curl", "-sS", "-o", "/dev/null", "-w", "%{http_code}",
                        "--max-time", "20", "-X", "POST", url,
                        "-H", "Content-Type: application/json", "--data", "{}"],
                       timeout=30)
    newcode = code(endpoint)
    existing = code("https://crm-api.enchantingmp.com/functions/v1/persist-brochure-version")
    print("PASS: Public preflight HTTP 200 and localhost CORS")
    print("Protected new function unauthenticated HTTP:", newcode)
    print("Existing Brochure function unauthenticated HTTP:", existing)
    if newcode != "401" or existing != "401":
        raise RuntimeError("Public function route smoke checks did not match safe authentication responses")

def main() -> None:
    if os.geteuid() != 0:
        raise RuntimeError("Run on VPS as root (staging operator)")
    if len(sys.argv) != 2:
        raise RuntimeError("Usage: deploy-reviewed-pdf-brochure-staging.py /path/to/extracted-archive")
    package = Path(sys.argv[1]).resolve()
    migration = package / "staging-only-migrations/20261209130000_pdf_pricing_review_evidence.sql"
    edge = package / "supabase/functions/persist-reviewed-pdf-brochure/index.ts"
    for p in (migration, edge, MAIN, BRIDGE, OUTER):
        if not p.is_file() or p.is_symlink():
            raise RuntimeError(f"STOP: expected regular file missing: {p}")
    if "crm_reviewed_pdf_pricing_evidence" not in migration.read_text():
        raise RuntimeError("PDF evidence migration is not the expected migration")
    source = edge.read_text()
    if ('const BUCKET = "crm-reviewed-brochure-pdfs-private"' not in source
        or 'Deno.serve(' not in source or "requireActiveEmployee" not in source):
        raise RuntimeError("Protected reviewed PDF Edge function did not match its contract")
    assert_staging_container(EDGE_CONTAINER, "/home/deno/functions", FUNCTIONS)
    assert_staging_container(BRIDGE_CONTAINER, "/etc/traefik/bridge.yml", BRIDGE)
    if db("SELECT current_database();") != DB:
        raise RuntimeError("STOP: wrong PostgreSQL database")
    # Supabase schemas are owned by the database owner, not the low-privilege
    # local postgres login. Check the authorized owner before any SQL writes.
    privilege_check = """
      SELECT CASE WHEN current_database() = 'crm_migration_test'
        AND current_user = 'supabase_admin'
        AND pg_get_userbyid((SELECT datdba FROM pg_database WHERE datname=current_database())) = 'supabase_admin'
        AND has_schema_privilege(current_user,'public','CREATE')
        AND has_schema_privilege(current_user,'storage','USAGE')
        AND has_table_privilege(current_user,'storage.buckets','INSERT')
        THEN 'READY' ELSE 'DENIED' END
    """
    try:
        migration_role_status = db(privilege_check, MIGRATION_ROLE)
    except RuntimeError as exc:
        raise RuntimeError("STOP: Cannot authenticate as existing staging schema owner supabase_admin; "
                           "no GRANT/ownership changes attempted. " + str(exc)) from exc
    if migration_role_status != "READY":
        raise RuntimeError("STOP: supabase_admin is not confirmed to own this staging database "
                           "and have the required schema/bucket permissions. No changes made.")
    print("PASS: Staging migration role supabase_admin verified with CREATE and storage INSERT rights.")
    basics = db("""SELECT CASE WHEN
        to_regclass('public.brochure_versions') IS NOT NULL AND
        to_regclass('public.crm_routing_registry') IS NOT NULL AND
        to_regclass('public.crm_employees') IS NOT NULL AND
        to_regclass('auth.users') IS NOT NULL AND
        to_regclass('storage.buckets') IS NOT NULL AND
        EXISTS(SELECT 1 FROM pg_proc WHERE proname='persist_authoritative_brochure_version')
        THEN 'READY' ELSE 'MISSING' END""")
    if basics != "READY":
        raise RuntimeError("STOP: Staging database missing Brochure pricing persistence prerequisites")
    for p in (FUNCTIONS / "_shared/employee-auth.ts", FUNCTIONS / "_shared/portal-snapshot.ts"):
        if not p.is_file():
            raise RuntimeError(f"STOP: existing function dependency missing: {p}")
    if TARGET.exists() and (TARGET.is_symlink() or not TARGET.is_file()):
        raise RuntimeError("STOP: Unexpected existing Edge Function target is not a regular file.")
    original = {p:p.read_text() for p in (MAIN, BRIDGE, OUTER)}
    proposed = {
        MAIN: updated_main(original[MAIN]),
        BRIDGE: updated_bridge(original[BRIDGE]),
        OUTER: updated_outer(original[OUTER]),
    }
    for p,text in proposed.items():
        if text.count(NEW_FN) != 1:
            raise RuntimeError(f"STOP: new function registration not unique in {p}")
    print("PASS: Staging identity, existing dependencies, and all three routing anchors verified.")
    if os.getenv("CRM_PDF_STAGING_PREFLIGHT_ONLY") == "1":
        print("PASS: READ-ONLY staging preflight. No files, database objects, or containers changed.")
        return
    # The SQL is additive/idempotent and transactional. No production DB is accessed.
    command(["docker", "exec", "-i", DB_CONTAINER, "psql", "-X", "-v",
             "ON_ERROR_STOP=1", "-U", MIGRATION_ROLE, "-d", DB],
            input=migration.read_text(), timeout=75)
    # PostgREST caches exposed tables; an existing table may otherwise cause
    # HTTP 502 when the protected Edge function first reads its audit row.
    db("NOTIFY pgrst, 'reload schema';", MIGRATION_ROLE)
    state = db("""SELECT CASE WHEN to_regclass('public.crm_reviewed_pdf_pricing_evidence') IS NOT NULL
        AND EXISTS (SELECT 1 FROM storage.buckets
        WHERE id='crm-reviewed-brochure-pdfs-private' AND public=false
        AND file_size_limit=15728640) THEN 'READY' ELSE 'MISSING' END""")
    if state != "READY":
        raise RuntimeError("STOP: private staging PDF evidence bucket/table were not confirmed")
    print("PASS: Private reviewed PDF evidence database prerequisites created.")

    backup_time = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")
    existing_edge = TARGET.read_bytes() if TARGET.exists() else None
    changed: list[Path] = []
    try:
        TARGET.parent.mkdir(parents=True, exist_ok=True)
        if existing_edge is not None:
            shutil.copy2(TARGET, str(TARGET)+".before-reviewed-pricing-"+backup_time+".bak")
        TARGET.write_text(source)
        changed.append(TARGET)
        for p,content in proposed.items():
            if content == original[p]: continue
            shutil.copy2(p, str(p)+".before-reviewed-pricing-"+backup_time+".bak")
            # Write into the SAME inode: bridge.yml is single-file bind-mounted.
            p.write_text(content)
            changed.append(p)
        print("PASS: Function installed and three narrow routing layers updated.")
        command(["docker", "restart", EDGE_CONTAINER], timeout=50)
        command(["docker", "restart", BRIDGE_CONTAINER], timeout=50)
        time.sleep(2)
        run_smoke()
    except Exception:
        print("ERROR: Rolling back only Edge function / routing edits; additive staging schema retained.", file=sys.stderr)
        for p in reversed(changed):
            if p == TARGET:
                if existing_edge is None: p.unlink(missing_ok=True)
                else: p.write_bytes(existing_edge)
            else:
                p.write_text(original[p])
        if changed:
            try:
                command(["docker", "restart", EDGE_CONTAINER], timeout=50)
                command(["docker", "restart", BRIDGE_CONTAINER], timeout=50)
            except Exception as rollback_error:
                print("WARNING: Staging rollback restarts need inspection:", rollback_error,
                      file=sys.stderr)
        raise
    print("PASS: Staging reviewed PDF Brochure Pricing endpoint deployed; no production service restarted.")
    print("NEXT: Re-upload the original PDF in localhost CRM, review prices, Save & Link Pricing.")

if __name__ == "__main__":
    try: main()
    except Exception as exc:
        print("FAIL:", exc, file=sys.stderr)
        sys.exit(1)
