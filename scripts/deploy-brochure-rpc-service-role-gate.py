#!/usr/bin/env python3
"""Deploy one staging-only Brochure RPC guard fix; never restart or reconfigure services.
Usage (root on staging VPS):
  CRM_BROCHURE_RPC_PREFLIGHT_ONLY=1 python3 script.py <extracted-bundle-dir>
  python3 script.py <extracted-bundle-dir>
Only an authenticated internal service-role diagnostic is used; no key is printed.
"""
from __future__ import annotations
import json
import os
from pathlib import Path
import subprocess
import sys

DB_CONTAINER = "enchanting-crm-staging-db"
EDGE_CONTAINER = "enchanting-crm-staging-functions"
STORAGE_CONTAINER = "enchanting-crm-staging-storage"
DATABASE = "crm_migration_test"
OWNER = "supabase_admin"
FUNCTION = "public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)"

def call(args: list[str], *, payload: str | None = None, timeout: int = 45) -> str:
    done = subprocess.run(args, input=payload, text=True,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          timeout=timeout)
    if done.returncode != 0:
        raise RuntimeError((done.stderr or done.stdout).strip()[-1100:])
    return done.stdout.strip()

def query(sql: str) -> str:
    return call(["docker", "exec", DB_CONTAINER, "psql", "-X", "-v",
                 "ON_ERROR_STOP=1", "-U", OWNER, "-d", DATABASE,
                 "-At", "-c", sql])

def rpc_security_check() -> str:
    return query("""
SELECT CASE
 WHEN current_database() <> 'crm_migration_test' OR current_user <> 'supabase_admin'
      THEN 'STOP: database/role identity'
 WHEN to_regprocedure('public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)') IS NULL
      THEN 'STOP: Brochure RPC missing'
 WHEN NOT (SELECT p.prosecdef AND pg_get_userbyid(p.proowner)='supabase_admin'
           FROM pg_proc p
           WHERE p.oid=to_regprocedure('public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)'))
      THEN 'STOP: Function owner/security definer'
 WHEN has_function_privilege('anon',
        to_regprocedure('public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)'),'EXECUTE')
      OR has_function_privilege('authenticated',
        to_regprocedure('public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)'),'EXECUTE')
      OR NOT has_function_privilege('service_role',
        to_regprocedure('public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)'),'EXECUTE')
      THEN 'STOP: Browser roles have unexpected function privileges'
 ELSE 'PASS' END;""")

def deployed_guard_present() -> bool:
    return query("""
SELECT CASE WHEN position(
  'request.jwt.claims' IN pg_get_functiondef(
  to_regprocedure('public.persist_authoritative_brochure_version(uuid,jsonb,jsonb)'))) > 0
  THEN 'YES' ELSE 'NO' END;""") == "YES"

def internal_rpc_smoke() -> None:
    """A non-existent p_actor and empty snapshot force an error before ANY insert.
    The error must move to the SECOND guard ('Active linked employee required').
    The first service-role guard must no longer misidentify the function owner.
    """
    info=json.loads(call(["docker","inspect",EDGE_CONTAINER]))[0]
    env=dict(v.split("=",1) for v in info["Config"]["Env"] if "=" in v)
    key=env.get("SUPABASE_SERVICE_ROLE_KEY") or env.get("SUPABASE_SECRET_KEY")
    if not key:
        raise RuntimeError("STOP: Staging functions service-role key not available internally")
    source=r'''
const fs = require("fs");
const key = JSON.parse(fs.readFileSync(0, "utf8")).key;
(async () => {
  const response = await fetch(
    "http://enchanting-crm-staging-kong:8000/rest/v1/rpc/persist_authoritative_brochure_version",
    {
      method: "POST",
      headers: {"apikey":key, "Authorization":"Bearer "+key,
        "Content-Type":"application/json"},
      body:JSON.stringify({
        p_actor:"00000000-0000-0000-0000-000000000000",
        p_brochure:{},
        p_source_quote:{}
      })
    }
  );
  const result=await response.json().catch(()=>({}));
  const message=String(result.message || result.error || "");
  // Never print a token, a request body or the response details.
  const ok=message.includes("Active linked employee required");
  console.log("Authenticated service-role RPC boundary:", ok ?
    "PASS — reached employee identity check" :
    "FAIL — HTTP "+response.status+" / "+String(result.code||"unknown"));
  if(!ok)process.exitCode=1;
})().catch(err=>{console.error("Internal RPC smoke failed:",err.message);process.exitCode=1;});
'''
    out=call(["docker","exec","-i",STORAGE_CONTAINER,"node","-e",source],
             payload=json.dumps({"key":key}),timeout=35)
    if "PASS — reached employee identity check" not in out:
        raise RuntimeError("STOP: Server-side authorization smoke test did not pass")
    print(out)

def main() -> None:
    if os.geteuid()!=0:
        raise RuntimeError("This staging-only repair must run from the VPS root shell.")
    if len(sys.argv)!=2:
        raise RuntimeError("Usage: python3 deploy-brochure-rpc-service-role-gate.py <bundle-dir>")
    migration=(Path(sys.argv[1]).resolve()
      / "staging-only-migrations/20261209160000_brochure_rpc_service_role_gate.sql")
    if not migration.is_file() or migration.is_symlink():
        raise RuntimeError("STOP: Reviewed staging migration missing")
    sql=migration.read_text()
    if "crm_migration_test" not in sql or "request.jwt.claims" not in sql:
        raise RuntimeError("STOP: Migration content is not the reviewed staging role fix")
    status=rpc_security_check()
    if status!="PASS":
        raise RuntimeError("STOP: "+status)
    print("PASS: Service-role-only RPC, SECURITY DEFINER owner and staging database verified.")
    if os.getenv("CRM_BROCHURE_RPC_PREFLIGHT_ONLY")=="1":
        print("PASS: READ-ONLY preflight — no database changes or container restarts.")
        return

    call(["docker","exec","-i",DB_CONTAINER,"psql","-X","-v",
          "ON_ERROR_STOP=1","-U",OWNER,"-d",DATABASE],
         payload=sql,timeout=60)
    if rpc_security_check()!="PASS" or not deployed_guard_present():
        raise RuntimeError("STOP: Database function changed unexpectedly after migration")
    print("PASS: Corrected service-role guard committed; existing EXECUTE grants preserved.")
    internal_rpc_smoke()
    print("PASS: Staging PDF Brochure RPC ready for an authenticated Save & Link retry.")
    print("No production database, CRM employee record, approval or Traefik service was changed.")

if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        print("FAIL:",exc,file=sys.stderr)
        sys.exit(1)
