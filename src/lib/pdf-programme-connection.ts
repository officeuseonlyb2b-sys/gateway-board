/**
 * Link a PDF-reviewed itinerary to a real CRM Cloud Programme.
 * A printed draft quote is evidence of travel content, NOT evidence of
 * a finalized quotation, approved commercial snapshot or published package.
 */
import type { ItineraryRecord } from "@/lib/itineraries-store";
import type { SavedQuote } from "@/lib/quotes-store";
import type { BrochureVersion } from "@/lib/brochures-store";
import type { RouteCityReference } from "@/lib/programme-routing-identity";
import type { CloudRouting } from "@/lib/crm-routing-registry";
import { savedProgrammeFromCloud, verifyPdfAgainstCloudProgrammes } from "@/lib/pdf-existing-programme-match";
import { exactSavedBrochuresForPdf, reviewedPdfProgramme } from "@/lib/pdf-routing-review";
import { syncRoutingToCloud } from "@/lib/crm-routing-registry";

export type PdfCloudLink = {
  record: ItineraryRecord;
  programme: ReturnType<typeof savedProgrammeFromCloud>;
  message: string;
};
const normalized = (value: string) => value.trim().toLocaleLowerCase();

export function linkVerifiedPdfProgramme(
  record: ItineraryRecord,
  cloud: readonly CloudRouting[],
  quotes: readonly SavedQuote[],
  brochures: readonly BrochureVersion[],
  cities: RouteCityReference[],
): PdfCloudLink | null {
  const verification = verifyPdfAgainstCloudProgrammes(record, cloud, quotes);
  if (verification.status !== "matched") return null;
  const row = verification.routing;
  const programme = verification.programme;
  const snapshot: NonNullable<ItineraryRecord["routingSnapshot"]> = {
    programmeId: row.programme_id,
    programmeCode: row.programme_code,
    programmeName: row.programme_name,
    startCity: row.start_city,
    endCity: row.end_city,
    nights: row.nights,
    daysCount: row.days,
    routingSummary: programme.routing_summary,
    routingFingerprint: row.routing_fingerprint,
    routing: row.routing,
    sourceQuotationId: "",
    sourceType: "manual",
    savedAt: row.updated_at,
  };
  const sourceMatches = exactSavedBrochuresForPdf(
    { ...record, programmeId: programme.id, routingFingerprint: row.routing_fingerprint },
    programme, quotes, brochures, cities,
  );
  // A Draft PDF cannot establish a saved Brochure source quote/hash.
  const exact = sourceMatches.length === 1 ? sourceMatches[0] : undefined;
  const version = exact?.version;
  return {
    programme,
    record: {
      ...record,
      code: record.code || row.programme_code,
      programmeId: row.programme_id,
      programmeName: row.programme_name,
      programmeCode: row.programme_code,
      routingFingerprint: row.routing_fingerprint,
      routingSnapshot: snapshot,
      cloudSyncStatus: "Cloud Synced",
      cloudSyncedAt: row.updated_at,
      cloudActive: true,
      ...(version ? {
        brochureId: version.brochure_id,
        brochureVersionId: version.id,
        costingQuoteId: exact.quote.id,
        costingVersion: version.version,
        pricingValidity: { from: version.validity_from, till: version.validity_till },
      } : {}),
      fieldSources: { ...record.fieldSources, code: record.code ? record.fieldSources?.code : "Programme" },
    },
    message: version
      ? "Exact saved Programme and source-matched finalized Brochure version linked. Portal approval still required."
      : "Exact saved CRM Programme linked. Draft PDF does not prove finalized Brochure Costing; pricing approval remains separate.",
  };
}

/**
 * An explicit button click can register a reviewed PDF ROUTE as a new CRM
 * Programme. This does not create, finalize or approve a Brochure Costing.
 * Read-only Cloud lookup must succeed first; no offline "success" fallback.
 */
export async function createReviewedPdfProgramme(
  record: ItineraryRecord,
  cloud: readonly CloudRouting[],
): Promise<PdfCloudLink> {
  if (!record.importIdentity?.startsWith("crm-pdf-review:"))
    throw new Error("Only a CRM-reviewed brochure PDF can create a routing Programme.");
  if (record.programmeId || record.routingSnapshot)
    throw new Error("A Programme is already linked. Do not create duplicates.");
  if (!record.days.length || !record.title.trim() || !record.nights || !record.daysCount)
    throw new Error("Programme name, duration and complete daily route are required.");

  const activeExact = verifyPdfAgainstCloudProgrammes(record, cloud);
  if (activeExact.status === "matched")
    throw new Error("An exact CRM Cloud Programme already exists. Re-upload the PDF to auto-link it.");
  if (activeExact.status === "ambiguous")
    throw new Error("Multiple existing CRM Programmes match this route. Review the master before saving.");

  const baseName = record.title.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "").toUpperCase().slice(0, 12) || "PACKAGE";
  const ownerCodes = new Set(cloud.map(row => normalized(row.programme_code)));
  let code = "";
  for (let attempt = 0; attempt < 20; attempt++) {
    const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
    const candidate = "PDF-" + baseName + "-" + suffix;
    if (!ownerCodes.has(normalized(candidate))) { code = candidate; break; }
  }
  if (!code) throw new Error("Cannot generate a unique Programme Code.");
  const drafted = reviewedPdfProgramme(record, crypto.randomUUID(), code);
  const next: ItineraryRecord = {
    ...record,
    code,
    programmeId: drafted.programme.id,
    programmeCode: code,
    programmeName: drafted.programme.name,
    routingFingerprint: drafted.snapshot.routingFingerprint,
    routingSnapshot: drafted.snapshot,
    fieldSources: { ...record.fieldSources, code: "Programme" },
  };
  const synced = await syncRoutingToCloud(next, undefined, false);
  if (synced.programme_id !== drafted.programme.id ||
      synced.programme_code !== code ||
      synced.routing_fingerprint !== drafted.snapshot.routingFingerprint ||
      !synced.active || synced.deleted_at)
    throw new Error("CRM Cloud did not confirm this Programme Code and exact saved routing.");

  return {
    record: {
      ...next,
      routingSnapshot: { ...drafted.snapshot, savedAt: synced.updated_at },
      cloudSyncStatus: "Cloud Synced",
      cloudSyncedAt: synced.updated_at,
      cloudActive: true,
      status: "Routing Saved",
      updatedAt: new Date().toISOString(),
    },
    programme: drafted.programme,
    message: "PDF Programme saved and linked in CRM Cloud. Brochure pricing remains a Draft requiring finalization and separate approval.",
  };
}
