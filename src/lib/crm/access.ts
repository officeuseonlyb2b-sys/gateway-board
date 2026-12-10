import { auth, useAuth, useAuthLifecycle, type AuthUser } from "@/lib/auth-mock";
import { listEmployees, useCrmQueries, useEmployees } from "./store";
import type { AppRole, DataScope, Department, Employee } from "./types";

export interface AccessProfile {
  employee?: Employee;
  role: AppRole | "";
  department: Department;
  dataScope: DataScope;
  unit: string;
  canAssign: boolean;
  canManageTeam: boolean;
  /** Read/use the shared costing catalogue. Separate from edit rights. */
  canReadCostingMasters: boolean;
  /** Create, edit, or delete global costing masters. */
  canManageCostingMasters: boolean;
  permissions: string[];
  accountReady: boolean;
}

export const COSTING_MASTER_READ_ROLES = [
  "Super Admin",
  "Sales Manager",
  "Senior Sales Executive",
  "Sales Executive",
] as const;

export function canReadCostingMasters(role: AppRole | "" | null) {
  return COSTING_MASTER_READ_ROLES.includes(role as (typeof COSTING_MASTER_READ_ROLES)[number]);
}

export function canManageCostingMasters(role: AppRole | "" | null) {
  return role === "Super Admin";
}

export const isSalesRole = (role: AppRole | "" | null) =>
  [
    "Sales Executive",
    "Senior Sales Executive",
    "Assistant Manager",
    "Sales Manager",
    "Sales Head",
  ].includes(role || "");
export const isSeniorSalesRole = (role: AppRole | "" | null) => role === "Senior Sales Executive";
export const isSalesManagerRole = (role: AppRole | "" | null) =>
  ["Assistant Manager", "Sales Manager", "Sales Head"].includes(role || "");

/** Sales records created before role casing was standardised still resolve safely. */
export function normalizeRole(role?: string | null): AppRole | "" {
  const normalized = role?.trim().toLocaleLowerCase();
  if (normalized === "sales manager") return "Sales Manager";
  if (normalized === "senior sales executive") return "Senior Sales Executive";
  if (normalized === "sales executive") return "Sales Executive";
  if (normalized === "super admin") return "Super Admin";
  return (role?.trim() as AppRole | undefined) || "";
}

export function employeeForAuthUser(employees: Employee[], user?: AuthUser | null) {
  if (!user) return undefined;
  const matches = employees.filter((employee) => employee.auth_user_id === user.id);
  return matches.length === 1 ? matches[0] : undefined;
}

export function employeeAccountActive(employee?: Employee) {
  return Boolean(employee?.auth_user_id && isEmployeeActive(employee) && isActiveAccount(employee));
}

/**
 * These mappings only cover labels present in the historical CRM import. They
 * are for frontend directory interpretation; database RLS remains authoritative.
 */
export function normalizeUnit(value?: string | null): string {
  const normalized = value?.trim().toLocaleLowerCase().replace(/\s+/g, " ") || "";
  if (["mp", "madhya pradesh", "madhya pradesh unit"].includes(normalized)) return "Madhya Pradesh";
  return value?.trim() || "";
}

export function normalizeDepartment(value?: string | null): string {
  const normalized = value?.trim().toLocaleLowerCase().replace(/\s+/g, " ") || "";
  if (["sales", "sales & marketing", "sales and marketing"].includes(normalized)) return "Sales";
  return value?.trim() || "";
}

export function normalizeEmployeeStatus(value?: string | null): string {
  const normalized = value?.trim().toLocaleLowerCase() || "";
  if (!normalized) return "";
  if (normalized === "exited") return "Exited";
  if (normalized === "active") return "Active";
  if (normalized === "inactive") return "Inactive";
  if (normalized === "on leave") return "On Leave";
  return value?.trim() || "";
}

function isEmployeeActive(employee: Employee): boolean {
  // Older JSON rows used true-like values. Deliberately do not accept arbitrary
  // non-empty strings so values such as "false" cannot grant access.
  const active = employee.active as unknown;
  return active === true || active === 1 || active === "true";
}

function isActiveAccount(employee: Employee): boolean {
  return (
    String(employee.account_status || "")
      .trim()
      .toLocaleLowerCase() === "active" &&
    normalizeEmployeeStatus(employee.employee_status) !== "Exited"
  );
}

/** Sales roles that the CRM role model allows to receive a Query. */
export function isCanonicalSalesRole(role?: string | null): boolean {
  return [
    "Sales Executive",
    "Senior Sales Executive",
    "Assistant Manager",
    "Sales Manager",
    "Sales Head",
  ].includes(normalizeRole(role));
}

export function canAccessPath(profile: AccessProfile, pathname: string) {
  if (!profile.accountReady) return false;
  if (profile.role === "Super Admin") return true;
  const path = pathname.replace(/\/$/, "");
  const common = [
    "/employee-home",
    "/profile",
    "/help",
    "/notifications",
    "/my-tasks",
    "/tasks/calendar",
    "/agents",
    "/clients",
    "/costing",
    "/drafts",
    "/quotes",
    "/brochures",
    "/routing-programs",
    "/destinations",
    "/new-lead",
    "/queries/query-tracker",
    "/queries/pipeline-board",
    "/queries/follow-up-desk",
    "/queries/my-sales-desk",
    "/queries/dashboard",
    "/queries/performance",
    "/queries/analytics",
  ];
  if (common.includes(path)) return true;
  // Sales employees can open the shared Itinerary Builder. The previous
  // path whitelist covered /brochures but not this child route, causing
  // every employee sidebar click to redirect back to their dashboard.
  // Pricing approval is STILL checked separately by the server's
  // portal_pricing_approver flag and independent-submitter rule.
  if (path === "/brochures/itineraries") return isSalesRole(profile.role);
  if (["/queries/review", "/queries/quotation-review", "/queries/assisted"].includes(path))
    return ["Sales Executive", "Senior Sales Executive", "Sales Manager"].includes(profile.role);
  // The existing Query Workspace route is shared by all Sales roles. The
  // workspace itself resolves the query through useAccessibleQueries, so this
  // only permits navigation to a record the employee is otherwise allowed to see.
  if (/^\/queries\/[^/]+$/.test(path)) return true;
  if (profile.role === "Sales Manager")
    return [
      "/queries/assignment-desk",
      "/queries/sales-control-tower",
      "/queries/executive-workload",
      "/sales-team",
    ].includes(path);
  return false;
}

export function isSalesAssignmentEligible(employee: Employee) {
  return (
    employeeAccountActive(employee) &&
    normalizeRole(employee.role) !== "Employee" &&
    (normalizeDepartment(employee.department) === "Sales" ||
      normalizeRole(employee.role) === "Owner / Director" ||
      employee.permissions?.includes("query.assignment.receive") ||
      employee.permission_grants?.includes("query.assignment.receive"))
  );
}

/** The frontend mirrors the database's same-unit Sales assignment boundary. */
export function eligibleSalesAssignees(actor: Employee | undefined, employees: Employee[]) {
  if (import.meta.env.DEV && actor) {
    console.debug("[crm] assignment actor", {
      id: actor.id,
      name: actor.name,
      role: actor.role,
      department: actor.department,
      unit: actor.unit,
      normalized_unit: normalizeUnit(actor.unit),
      active: actor.active,
      account_status: actor.account_status,
      employee_status: actor.employee_status,
      has_auth_user_id: Boolean(actor.auth_user_id),
    });
  }
  if (
    !actor ||
    normalizeRole(actor.role) !== "Sales Manager" ||
    !employeeAccountActive(actor) ||
    !normalizeUnit(actor.unit)
  )
    return [];
  const actorUnit = normalizeUnit(actor.unit);
  const candidates = employees.filter((employee) => {
    const reason =
      employee.id === actor.id
        ? "self"
        : normalizeUnit(employee.unit) !== actorUnit
          ? "different unit"
          : !isCanonicalSalesRole(employee.role)
            ? "non-Sales role"
            : !isEmployeeActive(employee)
              ? "inactive"
              : String(employee.account_status || "")
                    .trim()
                    .toLocaleLowerCase() !== "active"
                ? "account disabled"
                : normalizeEmployeeStatus(employee.employee_status) === "Exited"
                  ? "exited"
                  : !employee.auth_user_id
                    ? "missing auth link"
                    : null;
    if (import.meta.env.DEV) {
      console.debug("[crm] assignment candidate evaluated", {
        id: employee.id,
        name: employee.name,
        role: employee.role,
        department: employee.department,
        unit: employee.unit,
        normalized_unit: normalizeUnit(employee.unit),
        active: employee.active,
        account_status: employee.account_status,
        employee_status: employee.employee_status,
        has_auth_user_id: Boolean(employee.auth_user_id),
        eligibility: reason || "eligible",
      });
    }
    return !reason;
  });
  return candidates;
}

export function dashboardPathForUser(user?: AuthUser | null) {
  const verifiedEmployee = auth.lifecycle().employee;
  const employee =
    verifiedEmployee?.auth_user_id === user?.id
      ? verifiedEmployee
      : employeeForAuthUser(listEmployees(), user);
  if (!employeeAccountActive(employee)) return "/employee-home" as const;
  if (employee?.role === "Super Admin") return "/admin-console" as const;
  if (employee?.role === "Sales Manager") return "/queries/sales-control-tower" as const;
  if (employee?.role === "Senior Sales Executive" || employee?.role === "Sales Executive")
    return "/queries/my-sales-desk" as const;
  return "/employee-home" as const;
}

export function useAccessProfile(): AccessProfile {
  const user = useAuth();
  const authEmployee = useAuthLifecycle().employee;
  // Auth bootstrap owns the current employee. Do not touch the full CRM store
  // here: this hook is used by the layout/sidebar before the first app paint.
  const employee = authEmployee?.auth_user_id === user?.id ? authEmployee : undefined;
  const accountReady = employeeAccountActive(employee);
  const role = accountReady ? normalizeRole(employee!.role) : "";
  const superAdmin = role === "Super Admin";
  return {
    employee,
    role,
    accountReady,
    department: employee?.department || "Unassigned",
    dataScope: employee?.data_scope || "Own",
    unit: employee?.unit || "",
    canAssign: superAdmin || role === "Sales Manager",
    canManageTeam: superAdmin || role === "Sales Manager",
    canReadCostingMasters: accountReady && canReadCostingMasters(role),
    canManageCostingMasters: accountReady && canManageCostingMasters(role),
    // Department grants are dormant until the next phase.
    permissions: superAdmin
      ? [
          "query.create",
          "query.read",
          "query.work",
          "query.assign",
          "quotation.create",
          "quotation.send",
          "task.manage",
          "performance.read",
          "employee.manage",
        ]
      : [],
  };
}

export function useAccessibleQueries() {
  const queries = useCrmQueries();
  const profile = useAccessProfile();
  const employees = useEmployees();
  if (!profile.accountReady || !profile.employee) return [];
  if (profile.role === "Super Admin") return queries;
  const employee = profile.employee;
  const own = (query: (typeof queries)[number]) =>
    [query.owner].includes(employee.id) ||
    [query.owner].includes(employee.name) ||
    ((!query.owner || query.owner === "Unassigned") &&
      (query.created_by === employee.id || query.created_by === employee.name)) ||
    Boolean(
      query.shared_with_employee_ids?.includes(employee.id) ||
      query.review_support?.query_reviews?.some(
        (review) =>
          review.requested_by_employee_id === employee.id ||
          (review.reviewer_employee_id === employee.id && review.status !== "Cancelled"),
      ) ||
      query.review_support?.quotation_reviews?.some(
        (review) =>
          review.requested_by_employee_id === employee.id ||
          (review.reviewer_employee_id === employee.id && review.status !== "Cancelled"),
      ) ||
      query.review_support?.assistance?.some(
        (assignment) =>
          assignment.assigned_by_employee_id === employee.id ||
          (assignment.assistant_employee_id === employee.id && assignment.status !== "Cancelled"),
      ),
    );
  if (profile.role !== "Sales Manager") return queries.filter(own);
  const team = new Set(
    employees
      .filter((candidate) => candidate.department === "Sales" && candidate.unit === employee.unit)
      .flatMap((candidate) => [candidate.id, candidate.name]),
  );
  return queries.filter(
    (query) =>
      own(query) ||
      team.has(query.owner) ||
      (!query.owner &&
        (query.primary_unit === employee.unit ||
          Boolean(employee.unit && query.participating_units?.includes(employee.unit)))),
  );
}
