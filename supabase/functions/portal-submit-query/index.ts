import { clients, headers, json } from "../_shared/employee-auth.ts";
import {
  isPortalSubmissionId,
  normalizePortalQueryForm,
  portalAgentProfile,
  portalQueryRow,
} from "../_shared/portal-query.ts";

type RequestBody = { action?: unknown; form?: unknown; submissionId?: unknown };

function recordId(authUserId: string, submissionId: string) {
  return `portal-query:${authUserId}:${submissionId.toLowerCase()}`;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Authentication required" }, 401);
  const { admin } = clients();
  const { data: authResult, error: authError } = await admin.auth.getUser(token);
  const user = authResult.user;
  if (authError || !user) return json({ error: "Authentication required" }, 401);

  const agentResult = await admin
    .from("portal_b2b_agents")
    .select("id")
    .eq("auth_user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  if (agentResult.error || !agentResult.data) return json({ error: "Approved B2B agent access required" }, 403);

  let body: RequestBody;
  try {
    body = await request.json() as RequestBody;
  } catch {
    return json({ error: "Invalid request body" }, 400);
  }

  const profile = portalAgentProfile(user);
  if (body.action === "profile") return json({ approved: true, ...profile });
  if (body.action !== "submit") return json({ error: "Unknown action" }, 422);
  if (!isPortalSubmissionId(body.submissionId)) return json({ error: "A valid submission ID is required" }, 422);

  const normalized = normalizePortalQueryForm(body.form);
  if (!normalized.form) return json({ error: normalized.error || "Invalid Query details" }, 422);

  const id = recordId(user.id, body.submissionId);
  const existing = await admin.from("crm_queries").select("query_id").eq("id", id).maybeSingle();
  if (existing.error) {
    console.error("[portal-submit-query] idempotency lookup failed", existing.error.code);
    return json({ error: "CRM Query lookup failed" }, 502);
  }
  if (existing.data?.query_id) return json({ saved: true, queryId: existing.data.query_id, duplicate: true });

  const next = await admin.rpc("next_crm_query_number");
  if (next.error || typeof next.data !== "string" || !next.data.trim()) {
    console.error("[portal-submit-query] query number allocation failed", next.error?.code);
    return json({ error: "CRM Query ID allocation failed" }, 502);
  }

  const row = portalQueryRow({
    recordId: id,
    queryId: next.data,
    agentId: String(agentResult.data.id),
    authUserId: user.id,
    submittedAt: new Date().toISOString(),
    profile,
    form: normalized.form,
  });
  const inserted = await admin.from("crm_queries").insert(row).select("query_id").single();
  if (inserted.error) {
    // A concurrent retry can win the primary-key race after the first lookup.
    const retry = await admin.from("crm_queries").select("query_id").eq("id", id).maybeSingle();
    if (!retry.error && retry.data?.query_id) return json({ saved: true, queryId: retry.data.query_id, duplicate: true });
    console.error("[portal-submit-query] insert failed", inserted.error.code);
    return json({ error: "CRM Query could not be saved" }, 502);
  }
  return json({ saved: true, queryId: inserted.data.query_id, duplicate: false }, 201);
});

