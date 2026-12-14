import { clients, json, headers, requireActiveEmployee } from '../_shared/employee-auth.ts';
import { authoritativeBrochureErrors, serverSnapshotHash } from '../_shared/portal-snapshot.ts';

type JsonRecord = Record<string, unknown>;
const asRecord = (value: unknown): JsonRecord | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;

/** Only server-verified persisted identity can unlock Portal pricing.
 * The database RPC can return different envelopes between self-hosted revisions;
 * the actual database row is always authoritative, NOT the RPC reply shape.
 */
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const { admin } = clients();
  const actor = await requireActiveEmployee(request, admin);
  if (!actor) return json({ error: "Active linked CRM employee required" }, 403);

  let brochure: JsonRecord | null;
  let sourceQuote: JsonRecord | null;
  try {
    const payload = asRecord(await request.json());
    brochure = asRecord(payload?.brochure);
    sourceQuote = asRecord(payload?.sourceQuote);
  } catch {
    return json({ error: "Invalid JSON request" }, 400);
  }
  const errors = authoritativeBrochureErrors(brochure || {});
  if (!sourceQuote || sourceQuote.id !== brochure?.source_quote_id ||
      sourceQuote.content_hash !== brochure?.source_quote_hash) {
    errors.push("Original immutable quote ID and SHA256 identity must match the saved Brochure.");
  }
  if (errors.length) return json({ error: "Final Brochure source validation failed", errors: [...new Set(errors)] }, 422);

  const written = await admin.rpc("persist_authoritative_brochure_version", {
    p_actor: actor.id, p_brochure: brochure, p_source_quote: sourceQuote,
  });
  if (written.error) {
    // The RPC is responsible for rejecting changed or invalid authoritative pricing.
    // Never acknowledge a client-only rate-sheet as though it reached protected storage.
    const cause = written.error.message || "The authoritative database RPC rejected the save";
    return json({ error: "Final Brochure database save failed: " + cause.slice(0, 300) }, written.error.code === "P0001" ? 422 : 502);
  }

  // A 200 RPC return is NOT sufficient. Verify exact saved source IDs, prices,
  // server-side sha256 and immutable version lineage against persisted row.
  const readback = await admin.from("brochure_versions")
    .select("id,brochure_id,version,programme_id,route_fingerprint,source_quote_id,source_quote_hash,authoritative_snapshot_hash,snapshot")
    .eq("id", String(brochure!.id)).maybeSingle();
  const stored = readback.data;
  if (readback.error || !stored)
    return json({ error: "Final Brochure save was not confirmed by database readback" }, 502);

  const savedSnapshot = asRecord(stored.snapshot);
  // Match the submitted quote/rate matrix as well as the saved row: the RPC
  // must not acknowledge different priced content under a recycled UUID.
  const submittedHash = await serverSnapshotHash(admin, brochure!).catch(() => null);
  const hash = savedSnapshot
    ? await serverSnapshotHash(admin, savedSnapshot).catch(() => null)
    : null;
  const verified = typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) &&
    submittedHash === hash &&
    stored.authoritative_snapshot_hash === hash &&
    stored.id === brochure!.id &&
    stored.brochure_id === brochure!.brochure_id &&
    stored.version === brochure!.version &&
    stored.programme_id === brochure!.programme_id &&
    stored.route_fingerprint === brochure!.route_fingerprint &&
    stored.source_quote_id === brochure!.source_quote_id &&
    stored.source_quote_hash === brochure!.source_quote_hash &&
    savedSnapshot?.id === brochure!.id &&
    savedSnapshot?.source_quote_hash === brochure!.source_quote_hash &&
    !authoritativeBrochureErrors(savedSnapshot || {}).length;

  if (!verified) return json({ error: "Final Brochure readback hash, source quote, or Programme does not match; no verified version was linked" }, 409);
  const rpcResult = asRecord(written.data);
  return json({
    brochureVersionId: stored.id,
    snapshotHash: hash,
    duplicate: rpcResult?.duplicate === true,
    confirmed: true,
  }, rpcResult?.duplicate === true ? 200 : 201);
});
