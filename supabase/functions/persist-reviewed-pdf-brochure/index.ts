/**
 * Persist a reviewable Brochure version from the ORIGINAL uploaded CRM PDF.
 * This does NOT approve pricing or publish a Portal package.
 *
 * Security:
 * - authenticated active CRM employee
 * - actual PDF bytes SHA-256 bound to source ID and brochure source hash
 * - private original PDF retained for the DIFFERENT authorised approver
 * - immutable Brochure snapshot persisted with existing security-definer RPC
 * - existing Portal snapshot approval and publication checks remain unchanged
 */
import { clients, json, headers, requireActiveEmployee } from "../_shared/employee-auth.ts";
import { authoritativeBrochureErrors, serverSnapshotHash } from "../_shared/portal-snapshot.ts";

const BUCKET = "crm-reviewed-brochure-pdfs-private";
const MAX_BYTES = 15 * 1024 * 1024;
const validUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const sha256 = async (data: Uint8Array) => {
  const bytes = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(bytes)].map((n) => n.toString(16).padStart(2, "0")).join("");
};
const bad = (s: string) => json({error:s}, 422);

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, {headers});
  if (request.method !== "POST") return json({error:"Method not allowed"},405);
  const {admin} = clients();
  const actor = await requireActiveEmployee(request,admin);
  if (!actor) return json({error:"Active CRM employee required"},403);
  let body: {
    pdfBase64?: unknown;
    brochure?: Record<string,unknown>;
    sourceFilename?: unknown;
    humanReviewed?: unknown;
  };
  try { body = await request.json(); }
  catch { return bad("Invalid PDF review payload"); }
  if (!body || body.humanReviewed !== true)
    return bad("A human must explicitly review the imported PDF prices before submitting.");
  const brochure = body.brochure || {};
  if (!validUuid(brochure.id) || !validUuid(brochure.brochure_id))
    return bad("Immutable Brochure version and family UUIDs are required.");
  if (typeof body.pdfBase64 !== "string" || body.pdfBase64.length > MAX_BYTES * 1.38 ||
      !/^[a-z0-9+/]+={0,2}$/i.test(body.pdfBase64))
    return bad("Original PDF source is missing or too large.");
  let data: Uint8Array;
  try { data=Uint8Array.from(atob(body.pdfBase64), (c)=>c.charCodeAt(0)); }
  catch { return bad("Source PDF encoding is invalid."); }
  if (data.byteLength < 100 || data.byteLength > MAX_BYTES ||
      new TextDecoder().decode(data.slice(0,5)) !== "%PDF-")
    return bad("Original source must be a valid CRM PDF under 15 MB.");
  const sourceHash = await sha256(data);
  const sourceId = "pdf:sha256:" + sourceHash;
  if (brochure.source_quote_id !== sourceId || brochure.source_quote_hash !== sourceHash ||
      brochure.source_kind !== "Reviewed PDF" ||
      brochure.status !== "Ready for Review")
    return bad("Brochure source identity must match the exact original PDF SHA-256; it is not an approved quotation.");
  if (authoritativeBrochureErrors(brochure).length) return bad("Brochure data is incomplete.");
  const scenarios = brochure.scenarios;
  if (!Array.isArray(scenarios) || !scenarios.length || scenarios.length > 10000)
    return bad("Review requires positive per-person package-price scenarios from the PDF.");
  const identities = new Set<string>();
  for (const source of scenarios) {
    if (!source || typeof source !== "object") return bad("Malformed package-price scenario.");
    const scenario = source as Record<string,unknown>;
    const key = String(scenario.id || "");
    if (!key || identities.has(key) ||
        !Number.isInteger(Number(scenario.pax)) || Number(scenario.pax) < 1 ||
        typeof scenario.hotel_category !== "string" || !scenario.hotel_category.trim() ||
        typeof scenario.accommodation_option_id !== "string" || !scenario.accommodation_option_id.trim() ||
        typeof scenario.transport !== "string" || !scenario.transport.trim() ||
        !["Single Sharing","Twin Sharing","Triple Sharing","Quad Sharing"].includes(String(scenario.occupancy)) ||
        !Number.isFinite(Number(scenario.price_per_person)) || Number(scenario.price_per_person) <= 0 ||
        Number(scenario.group_total) !== Math.round(Number(scenario.pax) * Number(scenario.price_per_person) * 100)/100 ||
        scenario.currency !== "INR")
      return bad("A package-price scenario is missing or invalid. Do not substitute unavailable prices.");
    identities.add(key);
  }
  const registry = await admin.from("crm_routing_registry")
    .select("programme_id,routing_fingerprint,programme_code,active")
    .eq("programme_id",brochure.programme_id)
    .maybeSingle();
  if (registry.error || !registry.data || !registry.data.active ||
      registry.data.routing_fingerprint !== brochure.route_fingerprint ||
      (brochure.programme_code && registry.data.programme_code !== brochure.programme_code))
    return bad("Saved, active canonical Programme and reviewed PDF routing must match exactly.");
  const contentHash = await serverSnapshotHash(admin,brochure).catch(()=>null);
  if (!contentHash) return json({error:"Cannot establish authoritative Brochure checksum"},502);

  const prior = await admin.from("crm_reviewed_pdf_pricing_evidence")
    .select("source_sha256,storage_path,programme_id,route_fingerprint")
    .eq("brochure_version_id",brochure.id)
    .maybeSingle();
  if (prior.error) return json({error:"PDF provenance lookup failed"},502);
  if (prior.data) {
    if (prior.data.source_sha256 !== sourceHash ||
        prior.data.programme_id !== brochure.programme_id ||
        prior.data.route_fingerprint !== brochure.route_fingerprint)
      return bad("A different original PDF already owns this immutable Brochure version.");
    const existing = await admin.from("brochure_versions").select("authoritative_snapshot_hash")
      .eq("id",brochure.id).maybeSingle();
    if (existing.data?.authoritative_snapshot_hash !== contentHash)
      return bad("Saved Brochure snapshot checksum differs from this review.");
    return json({brochureVersionId:brochure.id,snapshotHash:contentHash,sourceSha256:sourceHash,duplicate:true});
  }

  const storagePath = brochure.id + "/" + sourceHash + ".pdf";
  const upload = await admin.storage.from(BUCKET)
    .upload(storagePath,data,{contentType:"application/pdf",upsert:false});
  if (upload.error) {
    // A previous attempt may have uploaded the original file successfully but
    // failed before writing the audit row. Retry only if private stored bytes
    // hash to the EXACT same PDF, never silently overwrite different evidence.
    const old = await admin.storage.from(BUCKET).download(storagePath);
    if (old.error || !old.data ||
        await sha256(new Uint8Array(await old.data.arrayBuffer())) !== sourceHash)
      return json({error:"Private original PDF storage failed or conflicts with existing evidence"},502);
  }
  const sourceQuote = {
    id:sourceId, content_hash:sourceHash,
    source_type:"Reviewed CRM PDF", source_filename:String(body.sourceFilename||"Brochure.pdf").slice(0,180),
    submitted_by:actor.id,
  };
  const saved = await admin.rpc("persist_authoritative_brochure_version", {
    p_actor:actor.id, p_brochure:brochure,p_source_quote:sourceQuote,
  });
  if (saved.error || saved.data?.brochureVersionId !== brochure.id)
    return json({error:saved.error?.message || "Authoritative PDF Brochure persistence failed"},422);

  const created = await admin.from("crm_reviewed_pdf_pricing_evidence").insert({
    brochure_version_id:brochure.id,source_sha256:sourceHash,
    source_quote_id:sourceId,programme_id:brochure.programme_id,
    route_fingerprint:brochure.route_fingerprint,
    storage_bucket:BUCKET,storage_path:storagePath,
    source_filename:String(body.sourceFilename||"Brochure.pdf").slice(0,180),
    submitted_by:actor.id,
  }).select("brochure_version_id").single();
  if (created.error || created.data?.brochure_version_id !== brochure.id)
    return json({error:"Original PDF audit record could not be confirmed; no approval reported"},502);
  return json({brochureVersionId:brochure.id,snapshotHash:contentHash,sourceSha256:sourceHash,duplicate:!!saved.data.duplicate},201);
});
