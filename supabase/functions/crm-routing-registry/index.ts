import { clients, headers, json, activeEmployee, type EmployeeRecord } from "../_shared/employee-auth.ts";

const text = (value: unknown, max: number) => typeof value === "string" && value.trim() && value.trim().length <= max ? value.trim() : "";
const normal = (value: unknown) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
function fingerprint(routing: unknown[]) { let hash = 2166136261; const source = JSON.stringify(routing.filter((item) => Number((item as { day?: unknown }).day) > 0).map((item) => { const row = item as Record<string, unknown>; return [Number(row.day), normal(row.from_city), normal(row.destination_city || row.overnight_city), normal(row.overnight_city), normal(row.program_text)]; })); for (let i = 0; i < source.length; i += 1) { hash ^= source.charCodeAt(i); hash = Math.imul(hash, 16777619); } return `route-v1-${(hash >>> 0).toString(16).padStart(8, "0")}`; }
async function caller(request: Request) { const { admin } = clients(); const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, ""); if (!token) return {}; const user = await admin.auth.getUser(token); if (user.error || !user.data.user) return {}; const found = await admin.from("crm_employees").select("data").eq("data->>auth_user_id", user.data.user.id).maybeSingle(); const employee = found.data?.data as EmployeeRecord | undefined; return activeEmployee(employee) ? { admin, user: user.data.user, employee } : {}; }
function validate(payload: Record<string, unknown>) { const nights = Number(payload.nights), days = Number(payload.days), routing = payload.routing; if (!["programmeId", "programmeCode", "programmeName", "itineraryId", "startCity", "endCity", "routingFingerprint"].every((key) => text(payload[key], key === "routingFingerprint" ? 256 : 240))) throw new Error("Routing identity is incomplete."); if (!Number.isInteger(nights) || nights < 1 || days !== nights + 1 || !Array.isArray(routing) || routing.length !== days) throw new Error("Routing duration is invalid."); const touring = routing.filter((item) => item && typeof item === "object" && Number((item as { day?: unknown }).day) > 0).sort((a, b) => Number((a as { day: number }).day) - Number((b as { day: number }).day)); if (touring.length !== days || touring.some((day, i) => Number((day as { day?: unknown }).day) !== i + 1) || touring.filter((day) => text((day as { overnight_city?: unknown }).overnight_city, 160)).length !== nights || touring.some((day) => !text((day as { from_city?: unknown }).from_city, 160) || !text((day as { destination_city?: unknown }).destination_city, 160))) throw new Error("Complete consecutive routing and overnight cities are required."); if (text(payload.routingFingerprint, 256) !== fingerprint(routing)) throw new Error("Routing fingerprint does not match the supplied routing."); return { nights, days, routing, overnight_cities: touring.slice(0, nights).map((day) => (day as { overnight_city: string }).overnight_city) }; }

Deno.serve(async (request) => { if (request.method === "OPTIONS") return new Response("ok", { headers }); if (request.method !== "POST") return json({ error: "Method not allowed." }, 405); try { const access = await caller(request); if (!access.admin || !access.user || !access.employee) return json({ error: "An active linked CRM account is required." }, 403); const body = await request.json(); const payload = (body.payload || {}) as Record<string, unknown>;
  if (body.action === "list") { const query = access.admin.from("crm_routing_registry").select("*").order("programme_code"); if (!Boolean(payload.includeInactive) || access.employee.role !== "Super Admin") query.eq("active", true); if (!Boolean(payload.includeDeleted) || access.employee.role !== "Super Admin") query.is("deleted_at", null); const result = await query; if (result.error) throw result.error; return json({ routings: result.data }); }
  if (access.employee.role !== "Super Admin") return json({ error: "Only an active linked Super Admin may change CRM routings." }, 403);
  if (body.action === "set_active") { const id = text(payload.programmeId, 120), expected = text(payload.expectedUpdatedAt, 64); if (!id || typeof payload.active !== "boolean" || !expected) return json({ error: "Programme ID, desired status and current version are required." }, 400); const updated = await access.admin.from("crm_routing_registry").update({ active: payload.active, updated_by: access.user.id }).eq("programme_id", id).eq("updated_at", expected).is("deleted_at", null).select().maybeSingle(); if (updated.error) throw updated.error; if (!updated.data) return json({ error: "Routing changed, was removed, or was updated by another admin; refresh before retrying." }, 409); return json({ routing: updated.data }); }
  if (body.action === "delete" || body.action === "restore") {
    const id = text(payload.programmeId, 120), expected = text(payload.expectedUpdatedAt, 64);
    if (!id || !expected) return json({ error: "Programme ID and current cloud version are required." }, 400);
    const prior = await access.admin.from("crm_routing_registry").select("*").eq("programme_id", id).maybeSingle();
    if (prior.error) throw prior.error;
    if (!prior.data || prior.data.updated_at !== expected) return json({ error: "Routing changed or no longer exists; refresh before retrying." }, 409);
    if (body.action === "delete") {
      const code = text(payload.programmeCode, 80).toUpperCase();
      if (code !== prior.data.programme_code?.trim().toUpperCase() || prior.data.deleted_at) {
        return json({ error: "Routing code mismatch or already removed. Refresh before retrying." }, 409);
      }
      const written = await access.admin.from("crm_routing_registry")
        .update({ active: false, deleted_at: new Date().toISOString(), deleted_by: access.user.id, updated_by: access.user.id })
        .eq("programme_id", id).eq("updated_at", expected).is("deleted_at", null).select().maybeSingle();
      if (written.error) throw written.error;
      if (!written.data) return json({ error: "Routing changed during removal; refresh before retrying." }, 409);
      return json({ routing: written.data });
    }
    if (!prior.data.deleted_at) return json({ error: "This routing has not been deleted." }, 409);
    const written = await access.admin.from("crm_routing_registry")
      .update({ active: true, deleted_at: null, deleted_by: null, updated_by: access.user.id })
      .eq("programme_id", id).eq("updated_at", expected).not("deleted_at", "is", null).select().maybeSingle();
    if (written.error) throw written.error;
    if (!written.data) return json({ error: "Routing changed during restoration; refresh before retrying." }, 409);
    return json({ routing: written.data });
  }
  if (body.action !== "sync") return json({ error: "Invalid routing action." }, 400);
  const checked = validate(payload);
  const identity = {
    programme_id: text(payload.programmeId, 120),
    programme_code: text(payload.programmeCode, 80).toUpperCase(),
    programme_name: text(payload.programmeName, 240),
    itinerary_id: text(payload.itineraryId, 160),
    start_city: text(payload.startCity, 160),
    end_city: text(payload.endCity, 160),
    routing_fingerprint: text(payload.routingFingerprint, 256),
  };
  const expected = payload.expectedUpdatedAt == null ? "" : text(payload.expectedUpdatedAt, 64);
  const allRows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await access.admin.from("crm_routing_registry").select("*").range(offset, offset + 999);
    if (page.error) throw page.error;
    allRows.push(...(page.data || []));
    if ((page.data || []).length < 1000) break;
  }
  const codeKey = (value: string) => value.trim().toUpperCase();
  const byId = allRows.find((row) => row.programme_id === identity.programme_id);
  const codeOwners = allRows.filter((row) => codeKey(row.programme_code) === identity.programme_code);
  const itineraryOwners = allRows.filter((row) => row.itinerary_id === identity.itinerary_id);
  const codeOwner = codeOwners.find((row) => row.programme_id !== identity.programme_id);
  if (codeOwner) {
    return json({ error: `Programme Code ${identity.programme_code} is already occupied by ${codeOwner.programme_name} (${codeOwner.programme_id}). Choose a different code; no existing routing was changed.` }, 409);
  }
  const itineraryOwner = itineraryOwners.find((row) => row.programme_id !== identity.programme_id);
  if (itineraryOwner) return json({ error: `Itinerary ID ${identity.itinerary_id} is already linked to another Programme. No existing routing was changed.` }, 409);
  if (byId && (codeKey(byId.programme_code) !== identity.programme_code || byId.itinerary_id !== identity.itinerary_id)) {
    return json({ error: "Programme identity does not match the existing routing. No existing routing was changed." }, 409);
  }
  if (byId && byId.deleted_at) return json({ error: `Programme Code ${identity.programme_code} belongs to a removed routing. Restore it before editing; its identity remains reserved.` }, 409);
  if (byId && !byId.active) return json({ error: `Programme Code ${identity.programme_code} is occupied by an inactive routing. Choose a different code; no existing routing was changed.` }, 409);
  if (byId && (!expected || byId.updated_at !== expected)) return json({ error: "Routing was changed by another admin; refresh before retrying." }, 409);
  if (!byId && expected) return json({ error: "Routing no longer exists; refresh before retrying." }, 409);
  const values = { ...identity, ...checked, active: true, updated_by: access.user.id };
  const write = byId
    ? await access.admin.from("crm_routing_registry").update(values).eq("programme_id", identity.programme_id).eq("updated_at", expected).select().maybeSingle()
    : await access.admin.from("crm_routing_registry").insert({ ...values, created_by: access.user.id }).select().maybeSingle();
  if (write.error) {
    const duplicate = write.error.code === "23505";
    const message = duplicate
      ? `Programme Code ${identity.programme_code} or Itinerary ID is already occupied. Choose a different code; no existing routing was changed.`
      : write.error.message;
    return json({ error: message }, duplicate || write.error.code === "40001" ? 409 : 400);
  }
  if (!write.data) return json({ error: "Routing changed before save; refresh and retry." }, 409);
  const readback = await access.admin.from("crm_routing_registry").select("*").eq("programme_id", identity.programme_id).eq("routing_fingerprint", identity.routing_fingerprint).single();
  if (readback.error || !readback.data) throw new Error("CRM Cloud write could not be verified.");
  return json({ routing: readback.data });
} catch (error) {
  const record = error && typeof error === "object" ? error as { message?: unknown; code?: unknown } : undefined;
  const message = error instanceof Error
    ? error.message
    : typeof record?.message === "string"
      ? record.message
      : "CRM Cloud routing request failed.";
  const status = record?.code === "40001" || record?.code === "23505" ? 409 : 400;
  return json({ error: message }, status);
} });
