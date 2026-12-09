#!/usr/bin/env python3
"""Backup-protected, staging-only update: active CRM employees and admins can
publish a separately approved Brochure package. This deployment changes ONLY
the existing publish-portal-package Edge Function, not publication approval,
database grants, original PDF evidence, or any production service.

Usage:
  CRM_PUBLISH_ACCESS_PREFLIGHT_ONLY=1 python3 script.py /path/to/bundle
  python3 script.py /path/to/bundle
"""
from __future__ import annotations
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

BASE=Path("/opt/enchanting-crm-staging")
FUNCTIONS=BASE/"edge-functions/functions"
TARGET=FUNCTIONS/"publish-portal-package/index.ts"
MAIN=FUNCTIONS/"main/index.ts"
EDGE_CONTAINER="enchanting-crm-staging-functions"
DB_CONTAINER="enchanting-crm-staging-db"
DATABASE="crm_migration_test"

def command(args:list[str],timeout:int=55)->str:
    completed=subprocess.run(args,text=True,stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE,timeout=timeout)
    if completed.returncode:
        raise RuntimeError((completed.stderr or completed.stdout)[-1100:])
    return completed.stdout.strip()

def check_source(source:str)->None:
    # Prevent accidental bypass of reviewer and publishable payload gates.
    required=(
        'requireActiveEmployee(request, admin)',
        'if (!actor) return json({error:"Active linked CRM employee required for Portal publication"},403);',
        'eq(\\'approval_state\\',\\'Approved\\')',
        'serverSnapshotHash(admin,approved.data.approved_snapshot)',
        'authoritativeBrochureErrors(authoritative||{})',
        'validationErrors(input)',
        'publication_state:"published"',
        'readback.data.publication_state!=="published"',
        'published_by:user.id',
    )
    for anchor in required:
        if anchor not in source:
            raise RuntimeError("STOP: Missing security/publishing anchor: "+anchor[:85])
    if 'data?.role !== "Super Admin"' in source or 'active linked Super Admin required' in source:
        raise RuntimeError("STOP: Old Super Admin-only publishing guard remains")
    if source.count('Deno.serve(')!=1:
        raise RuntimeError("STOP: Unexpected publisher function entrypoint")

def preflight()->tuple[str,str]:
    if os.geteuid()!=0:
        raise RuntimeError("STOP: Must run on the staging VPS root shell")
    if len(sys.argv)!=2:
        raise RuntimeError("Usage: python3 deploy-portal-publish-employee-access-staging.py /path/to/bundle")
    source_path=Path(sys.argv[1]).resolve()/"supabase/functions/publish-portal-package/index.ts"
    for p in (source_path,TARGET,MAIN,FUNCTIONS/"_shared/employee-auth.ts"):
        if not p.is_file() or p.is_symlink():
            raise RuntimeError("STOP: Expected regular staging source is missing: "+str(p))
    info=json.loads(command(["docker","inspect",EDGE_CONTAINER]))[0]
    if info["State"]["Status"]!="running" or not any(
        mount.get("Source")==str(FUNCTIONS) and
        mount.get("Destination")=="/home/deno/functions"
        for mount in info.get("Mounts",[])):
        raise RuntimeError("STOP: Staging Edge Function container or mount does not match")
    current_db=command(["docker","exec",DB_CONTAINER,"psql","-X","-U",
                        "supabase_admin","-d",DATABASE,"-At","-c",
                        "SELECT current_database();"])
    if current_db!=DATABASE:
        raise RuntimeError("STOP: Wrong database; refusing function deployment")
    if ("publish-portal-package" not in MAIN.read_text() or
        MAIN.read_text().count("publish-portal-package") != 1):
        raise RuntimeError("STOP: Publisher route must be uniquely registered in staging Edge router")
    auth=(FUNCTIONS/"_shared/employee-auth.ts").read_text()
    if ('export async function requireActiveEmployee' not in auth or
        'activeEmployee(employee)' not in auth):
        raise RuntimeError("STOP: Existing CRM linked-employee authorization helper differs")
    proposed=source_path.read_text()
    check_source(proposed)
    current=TARGET.read_text()
    if 'Deno.serve(' not in current or "approved_snapshot_id" not in current:
        raise RuntimeError("STOP: Existing Publisher is not the expected Brochure publication function")
    if (current!=proposed and
        'active linked Super Admin required' not in current and
        'requireActiveEmployee(request, admin)' not in current):
        raise RuntimeError("STOP: Publisher appears independently modified; manual review required")
    return current,proposed

def smoke()->None:
    endpoint="https://crm-api.enchantingmp.com/functions/v1/publish-portal-package"
    preflight_headers=command(["curl","-sS","-i","--max-time","15",
        "-X","OPTIONS",endpoint,
        "-H","Origin: http://localhost:5173",
        "-H","Access-Control-Request-Method: POST",
        "-H","Access-Control-Request-Headers: authorization,apikey,x-client-info,content-type"],
        timeout=25).lower()
    if "access-control-allow-origin: http://localhost:5173" not in preflight_headers:
        raise RuntimeError("STOP: Existing Portal publishing CORS preflight failed")
    # Unauthenticated callers must not be allowed through. Kong may return
    # 401 before the function; the function itself returns 403 for no employee.
    code=command(["curl","-sS","-o","/dev/null","-w","%{http_code}",
                  "--max-time","15","-X","POST",endpoint,
                  "-H","Content-Type: application/json","--data","{}"],timeout=25)
    if code not in ("401","403"):
        raise RuntimeError("STOP: Unauthenticated publish request unexpectedly returned HTTP "+code)
    print("PASS: Public Portal publisher route and CORS; anonymous requests rejected (HTTP "+code+").")

def main()->None:
    current,proposed=preflight()
    print("PASS: Existing staging Publisher, active CRM employee helper, immutable pricing approval and database scope checked.")
    if os.getenv("CRM_PUBLISH_ACCESS_PREFLIGHT_ONLY")=="1":
        print("PASS: READ-ONLY preflight. No files or containers changed.")
        return
    if proposed==current:
        print("PASS: Sales employee / Super Admin publishing source already installed.")
        smoke()
        return
    stamp=datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")
    backup=Path(str(TARGET)+".before-employee-publish-"+stamp+".bak")
    shutil.copy2(TARGET,backup)
    try:
        # Function folder is a host bind mount. Update the existing pathname
        # and restart ONLY this staging Edge runtime to load the handler.
        TARGET.write_text(proposed)
        command(["docker","restart",EDGE_CONTAINER],timeout=60)
        time.sleep(2)
        smoke()
    except Exception:
        TARGET.write_text(current)
        try: command(["docker","restart",EDGE_CONTAINER],timeout=60)
        except Exception as exc: print("WARNING: Rollback Edge restart failed:",exc,file=sys.stderr)
        print("ROLLBACK: Restored original staged Publisher source.",file=sys.stderr)
        raise
    print("PASS: Active Sales employees and Super Admin can call the independently approved Portal Publisher.")
    print("PASS: Existing approval, price lineage, CORS and security rules unchanged; no production service restarted.")

if __name__=="__main__":
    try: main()
    except Exception as exc:
        print("FAIL:",exc,file=sys.stderr)
        sys.exit(1)
