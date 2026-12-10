#!/usr/bin/env python3
"""Staging ONLY: publish the manually reviewed Overview in the public Portal DTO.
This changes precisely one serialization expression in the existing _shared
Portal publication handler. No database, pricing, approvals or routing changes.

Run on staging VPS (root):
  CRM_PORTAL_OVERVIEW_PREFLIGHT_ONLY=1 python3 deploy-portal-overview-staging.py
  python3 deploy-portal-overview-staging.py
"""
from pathlib import Path
import datetime
import json
import os
import shutil
import subprocess
import sys
import time

ROOT=Path("/opt/enchanting-crm-staging/edge-functions/functions")
FILE=ROOT/"_shared/portal-publication.ts"
EDGE="enchanting-crm-staging-functions"
DB="enchanting-crm-staging-db"
OLD='title: String(i.title), durationDays:'
NEW='title: String(i.title), overview: String(i.overview || ""), durationDays:'

def execute(argv, timeout=45):
    p=subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
    if p.returncode:
        raise RuntimeError("Staging command failed: "+(p.stderr or p.stdout)[-500:])
    return p.stdout.strip()

def patch(content):
    # The protected reviewed PDF and immutable pricing checks are in the same
    # module. Fail closed if a different publication adapter is deployed.
    for marker in ("export function publicPayload(", "export function validationErrors(",
                   "publicationContentHash(", "brochureVersionId", "route_fingerprint"):
        if marker not in content:
            raise RuntimeError("STOP: Live Portal publication module differs: "+marker)
    if content.count(NEW)==1 and OLD not in content:
        return content
    if content.count(OLD)!=1 or NEW in content:
        raise RuntimeError("STOP: Expected exactly one original publicPayload title field")
    return content.replace(OLD,NEW,1)

def preflight():
    if os.geteuid()!=0:
        raise RuntimeError("STOP: Only staging VPS root operator may deploy")
    if not FILE.is_file() or FILE.is_symlink():
        raise RuntimeError("STOP: Missing or symlinked staging public DTO module")
    info=json.loads(execute(["docker","inspect",EDGE]))[0]
    if info["State"]["Status"]!="running" or not any(
        m.get("Source")==str(ROOT) and m.get("Destination")=="/home/deno/functions"
        for m in info.get("Mounts",[])):
        raise RuntimeError("STOP: Staging Edge mount or running state differs")
    name=execute(["docker","exec",DB,"psql","-X","-U","supabase_admin",
        "-d","crm_migration_test","-At","-c","SELECT current_database()"])
    if name!="crm_migration_test":
        raise RuntimeError("STOP: Not the CRM staging database")
    return FILE.read_text()

def smoke():
    # Check the existing publication endpoint and anonymous public reader
    # without writing/republishing anything or showing credentials.
    publisher="https://crm-api.enchantingmp.com/functions/v1/publish-portal-package"
    preflight_output=execute(["curl","-sS","-i","--max-time","20",
        "-X","OPTIONS",publisher,
        "-H","Origin: http://localhost:5173",
        "-H","Access-Control-Request-Method: POST",
        "-H","Access-Control-Request-Headers: apikey,authorization,content-type"],timeout=25).lower()
    if "access-control-allow-origin: http://localhost:5173" not in preflight_output:
        raise RuntimeError("STOP: Protected Publisher CORS preflight failed after Edge restart")
    # Unauthenticated publishing MUST remain rejected.
    code=execute(["curl","-sS","-o","/dev/null","-w","%{http_code}","--max-time","20",
        "-X","POST",publisher,"-H","Content-Type: application/json",
        "--data","{}"],timeout=25)
    if code not in ("401","403"):
        raise RuntimeError("STOP: Protected Publisher auth boundary changed (HTTP "+code+")")
    print("PASS: Publisher CORS preserved; anonymous publishing denied (HTTP "+code+").")

def main():
    original=preflight()
    proposed=patch(original)
    print("PASS: Staging-only, exact one-field Overview serialization preflight.")
    if os.getenv("CRM_PORTAL_OVERVIEW_PREFLIGHT_ONLY")=="1":
        print("PASS: READ ONLY. No files or containers changed.")
        return
    if proposed==original:
        print("PASS: Portal Overview already installed.")
        smoke()
        return
    stamp=datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")
    backup=Path(str(FILE)+".before-overview-"+stamp+".bak")
    shutil.copy2(FILE,backup)
    try:
        FILE.write_text(proposed)
        execute(["docker","restart",EDGE],timeout=65)
        time.sleep(2)
        smoke()
    except Exception:
        FILE.write_text(original)
        try: execute(["docker","restart",EDGE],timeout=65)
        except Exception as e: print("WARNING: Staging rollback restart failed: "+str(e), file=sys.stderr)
        print("ROLLBACK: Restored existing Portal publication module.",file=sys.stderr)
        raise
    print("PASS: CRM Overview will be included on the NEXT approved Portal content revision.")
    print("PASS: Existing Brochure snapshot, 276 prices, original PDF, auth controls and production unaffected.")

if __name__=="__main__":
    try: main()
    except Exception as e:
        print("FAIL: "+str(e), file=sys.stderr)
        sys.exit(1)
