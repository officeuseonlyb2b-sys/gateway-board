import { supabase } from "@/integrations/supabase/client";
import { getItineraryBanner, toPortalPackagePayload, type ItineraryRecord } from "@/lib/itineraries-store";
import type { BrochureVersion } from "@/lib/brochures-store";
import type { SavedQuote } from "@/lib/quotes-store";

export type PortalPublicationReceipt = { packageId: string; slug: string; version: number; url: string; status: "published" };
export type PortalSnapshotStatus = { id: string; status: "Pending" | "Approved" | "Rejected"; version: number; submittedAt?: string; approvedAt?: string; snapshot?: Record<string, unknown> };
export type PortalApprovalQueueItem = { id: string; brochure_version_id: string; programme_id: string; route_fingerprint: string; version: number; snapshot_hash: string; submitted_at: string };
const asBase64 = async (blob: Blob) => {
  const buffer = await blob.arrayBuffer(); let binary = ""; new Uint8Array(buffer).forEach((byte) => { binary += String.fromCharCode(byte); }); return btoa(binary);
};
/** The Supabase SDK wraps HTTP 4xx/5xx as a generic non-2xx error.
 * Read ONLY the response's public-safe error field so CRM employees see the
 * actual failure, without printing JWTs, service keys or request payloads. */
async function edgeError(name: string, error: unknown): Promise<Error> {
  const wrapped = error as { message?: string; context?: unknown };
  const response = wrapped?.context instanceof Response ? wrapped.context : undefined;
  if (response) {
    try {
      const parsed = await response.clone().json() as { error?: unknown; message?: unknown };
      const detail = typeof parsed.error === "string" ? parsed.error :
        typeof parsed.message === "string" ? parsed.message : "";
      if (detail && detail.length <= 500)
        return new Error(name + " (HTTP " + response.status + "): " + detail);
    } catch { /* SDK may already have consumed the response body. */ }
    return new Error(name + " failed (HTTP " + response.status + ").");
  }
  return new Error(wrapped?.message || name + " failed.");
}

/** Invokes the protected Edge Function using the current CRM JWT. */
async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw await edgeError(name, error);
  if (data?.error) throw new Error(String(data.error));
  return data as T;
}
export async function submitPortalBrochureSnapshot(brochure: BrochureVersion): Promise<PortalSnapshotStatus> {
  const data = await invoke<{ snapshotId: string; status: PortalSnapshotStatus["status"]; version?: number; submittedAt?: string }>("submit-portal-brochure-snapshot", { brochureVersionId: brochure.id });
  if (!data.snapshotId || !data.status) throw new Error("Snapshot submission was not confirmed by the server.");
  return { id: data.snapshotId, status: data.status, version: data.version ?? brochure.version, submittedAt: data.submittedAt };
}
export async function getPortalBrochureSnapshot(snapshotId: string): Promise<PortalSnapshotStatus> {
  const data = await invoke<{ snapshot: PortalSnapshotStatus }>("get-portal-brochure-snapshot", { snapshotId });
  if (!data.snapshot?.id || !data.snapshot.status) throw new Error("Snapshot status was not confirmed by the server.");
  return data.snapshot;
}
export async function approvePortalBrochureSnapshot(snapshotId: string, verificationMethod: string, attestationReference: string, reviewerRemarks?: string, decision: "Approved" | "Rejected" = "Approved", rejectionReason?: string): Promise<PortalSnapshotStatus> {
  const data = await invoke<{ snapshotId: string; status: PortalSnapshotStatus["status"]; version: number; approvedAt?: string }>("approve-portal-brochure-snapshot", { snapshotId, decision, verificationMethod, attestationReference, reviewerRemarks, rejectionReason });
  if (!data.snapshotId || data.status !== decision) throw new Error("Snapshot review was not confirmed by the server.");
  return { id: data.snapshotId, status: data.status, version: data.version, approvedAt: data.approvedAt };
}
/** Submit the ORIGINAL PDF together with the explicit human-reviewed,
 * per-person price matrix. Server hashes and retains the private PDF. */
export async function persistReviewedPdfBrochureVersion(
  brochure: BrochureVersion,
  pdf: File,
): Promise<{brochureVersionId: string; sourceSha256: string; snapshotHash: string}> {
  if (pdf.type && pdf.type !== "application/pdf") throw new Error("Choose the original CRM PDF, not a screenshot.");
  if (pdf.size > 15 * 1024 * 1024) throw new Error("Source PDF exceeds the 15MB private evidence limit.");
  const data = await invoke<{brochureVersionId: string; sourceSha256: string; snapshotHash: string}>(
    "persist-reviewed-pdf-brochure",
    {brochure, pdfBase64: await asBase64(pdf), sourceFilename: pdf.name, humanReviewed: true},
  );
  if (data.brochureVersionId !== brochure.id ||
      data.sourceSha256 !== brochure.source_quote_hash ||
      !/^[a-f0-9]{64}$/.test(data.snapshotHash || ""))
    throw new Error("Server did not confirm the exact source PDF and immutable Brochure snapshot.");
  return data;
}

/** EMP_V24_CANONICAL_BROCHURE_RECEIPT
 * Confirm the exact saved ID AND SHA-256 from the protected backend. Older
 * self-hosted RPC versions use snake_case or a nested data envelope; support
 * their *receipt* format without ever trusting a browser-calculated hash.
 * Never mark a Brochure Final if the server receipt is missing/mismatched.
 */
export async function persistAuthoritativeBrochureVersion(brochure: BrochureVersion, sourceQuote: SavedQuote): Promise<void> {
  const raw = await invoke<unknown>("persist-brochure-version", { brochure, sourceQuote });
  const record = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown> : null;
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try { parsed = JSON.parse(raw); } catch {
      throw new Error("Final pricing save received a non-JSON server reply. Check the deployed persist-brochure-version Edge Function.");
    }
  }
  const top = record(parsed);
  const body = record(top?.data) || record(top?.result) || top;
  const versionId = body?.brochureVersionId ?? body?.brochure_version_id;
  const snapshotHash = body?.snapshotHash ?? body?.snapshot_hash ?? body?.authoritative_snapshot_hash;
  if (typeof versionId !== "string" || !versionId.trim()) {
    throw new Error("Final pricing was NOT confirmed: the server response has no Brochure Version ID. Deploy the protected persistence readback fix; existing prices were not approved or published.");
  }
  if (versionId !== brochure.id) {
    throw new Error("Final pricing was NOT confirmed: server returned a different Brochure Version ID. Existing source data was preserved.");
  }
  if (typeof snapshotHash !== "string" || !/^[a-f0-9]{64}$/.test(snapshotHash)) {
    throw new Error("Final pricing was NOT confirmed: server did not return a valid SHA-256 snapshot hash. Check the persistence Edge Function/database RPC readback.");
  }
}

export async function listPortalBrochureApprovalQueue(): Promise<PortalApprovalQueueItem[]> {
  const data = await invoke<{ snapshots: PortalApprovalQueueItem[] }>("list-portal-brochure-approval-queue", {}); return data.snapshots || [];
}
export async function publishItineraryToPortal(record: ItineraryRecord, brochure: BrochureVersion): Promise<PortalPublicationReceipt> {
  if (!record.banner) throw new Error("A package banner is required before publication.");
  const file = await getItineraryBanner(record.banner.assetKey);
  if (!file) throw new Error("The local banner cannot be found. Re-upload it before publication.");
  const { data, error } = await supabase.functions.invoke("publish-portal-package", { body: { itinerary: toPortalPackagePayload(record), direct_publish: true, brochure_version_id: brochure.id, banner: { base64: await asBase64(file), contentType: record.banner.type, name: record.banner.name } } });
  if (error) throw await edgeError("publish-portal-package", error);
  if (!data?.packageId || data.status !== "published") throw new Error("Portal did not confirm the publication readback.");
  return data as PortalPublicationReceipt;
}
