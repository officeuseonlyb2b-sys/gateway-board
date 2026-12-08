import type { SavedProgram } from "@/lib/wizard/agents-store";
import type { ItineraryRecord } from "@/lib/itineraries-store";
import { programmeRoutingFingerprint } from "@/lib/programme-routing-identity";

/**
 * A Cloud-verified PDF Programme must remain selectable within the current
 * browser session even when a slower background registry refresh overwrites
 * the Programme list. This is UI consistency only; server-side publication
 * independently re-checks Cloud routing and approved Brochure provenance.
 */
export type PdfVerifiedProgrammeSelection = {
  itineraryId: string;
  programme: SavedProgram;
  routingFingerprint: string;
};

export function cloudVerifiedProgrammeForRecord(
  record: Pick<ItineraryRecord,
    "id" | "programmeId" | "programmeCode" | "programmeName" |
    "routingFingerprint" | "cloudSyncStatus">,
  proof: PdfVerifiedProgrammeSelection | null,
): SavedProgram | undefined {
  if (!proof || record.cloudSyncStatus !== "Cloud Synced" ||
      proof.itineraryId !== record.id ||
      !record.programmeId || !record.routingFingerprint ||
      proof.programme.id !== record.programmeId ||
      proof.programme.code !== record.programmeCode ||
      proof.programme.name !== record.programmeName ||
      proof.programme.status !== "Active" ||
      proof.routingFingerprint !== record.routingFingerprint ||
      programmeRoutingFingerprint(proof.programme) !== record.routingFingerprint) return undefined;
  return proof.programme;
}

export function programmeCatalogueWithVerifiedPdf(
  programmes: readonly SavedProgram[],
  verified: SavedProgram | undefined,
): SavedProgram[] {
  if (!verified) return [...programmes];
  // Verified Cloud record wins over stale local copies with the same ID/code.
  const code = verified.code.toUpperCase();
  return [...programmes.filter((item) =>
    item.id !== verified.id && item.code.toUpperCase() !== code), verified]
    .sort((a,b)=>a.code.localeCompare(b.code));
}
