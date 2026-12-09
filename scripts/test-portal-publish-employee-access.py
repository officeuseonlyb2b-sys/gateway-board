"""Offline security regression: active Sales employees and Admins may publish
only independently approved authoritative Brochure packages."""
import importlib.util
from pathlib import Path

root=Path(__file__).resolve().parents[1]
func=(root/"supabase/functions/publish-portal-package/index.ts").read_text()
helper=(root/"supabase/functions/_shared/employee-auth.ts").read_text()
if not "requireActiveEmployee(request, admin)" in func:
    raise AssertionError("Missing active linked CRM employee backend auth gate")
assert 'data?.role !== "Super Admin"' not in func
assert 'employee.active === true' in helper
assert 'employee.account_status === "Active"' in helper
assert 'employee.employee_status !== "Exited"' in helper
assert 'data.user.id' in helper
assert "eq('approval_state','Approved')" in func
assert 'serverSnapshotHash(admin,approved.data.approved_snapshot)' in func
assert 'authoritativeBrochureErrors(authoritative||{})' in func
assert 'approved.data.brochure_version_id!==input.brochure.id' in func
assert 'validationErrors(input)' in func
assert 'published_by:user.id' in func
assert 'publication_state:"published"' in func
assert 'readback.data.publication_state!=="published"' in func
assert 'onlyActiveEmployeeCanApprove' not in func
assert 'portal_pricing_approver' in helper
# Reviewer authority remains separate: do not give any Sales employee
# permission to approve their own or another employee's price snapshot.
review=(root/"supabase/functions/approve-portal-brochure-snapshot/index.ts").read_text()
assert "requirePortalPricingApprover(request,admin)" in review
assert "record.submitted_by===reviewer.id" in review
module_path=root/"scripts/deploy-portal-publish-employee-access-staging.py"
spec=importlib.util.spec_from_file_location("publish_roles",module_path)
assert spec and spec.loader
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
module.check_source(func)
assert module.EDGE_CONTAINER=="enchanting-crm-staging-functions"
assert module.DATABASE=="crm_migration_test"
print("PASS: Active Sales employees AND Admins can publish; separate reviewer, exact approved snapshot, canonical pricing and backend auth remain mandatory.")
