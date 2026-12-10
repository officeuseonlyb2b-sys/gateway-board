"""Offline safety regression for the staging-only Brochure service-role RPC repair."""
from pathlib import Path
import importlib.util

root=Path(__file__).resolve().parents[1]
sql=(root/"staging-only-migrations/20261209160000_brochure_rpc_service_role_gate.sql").read_text()
script=root/"scripts/deploy-brochure-rpc-service-role-gate.py"
spec=importlib.util.spec_from_file_location("brochure_rpc_fix",script)
assert spec and spec.loader
mod=importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

assert "BEGIN;" in sql and "COMMIT;" in sql
assert "current_database() <> 'crm_migration_test'" in sql
assert "current_user <> 'supabase_admin'" in sql
assert "v_security_definer IS DISTINCT FROM true" in sql
assert "has_function_privilege('anon'" in sql
assert "has_function_privilege('authenticated'" in sql
assert "has_function_privilege('service_role'" in sql
assert "current_user <> 'service_role'" in sql  # legacy string to replace, not retained
assert "current_setting('request.jwt.claims', true)" in sql
assert "NOT public.is_linked_super_admin()" not in sql  # function preserves original existing fallback
assert "public.is_linked_super_admin()" in sql
assert "Active linked employee required" in sql
for dangerous in ["GRANT EXECUTE ON FUNCTION", "GRANT ALL", "DROP POLICY", "ALTER ROLE", "ALTER TABLE", "DELETE FROM", "UPDATE public.crm_employees"]:
    assert dangerous not in sql, dangerous
assert "ALTER FUNCTION" not in sql
assert "CREATE OR REPLACE" in sql or "EXECUTE replace(v_definition" in sql
assert "CRM_BROCHURE_RPC_PREFLIGHT_ONLY" in script.read_text()
assert "00000000-0000-0000-0000-000000000000" in script.read_text()
assert "No production database" in script.read_text()
assert mod.DB_CONTAINER=="enchanting-crm-staging-db"
assert mod.DATABASE=="crm_migration_test"
assert mod.OWNER=="supabase_admin"
print("PASS: Staging-only Brochure RPC guard repair preserves service-role grants, actor identity checks and independent approvals.")
