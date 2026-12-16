/**
 * Show pricing directly from the SAME saved Brochure inputs used by CRM Final
 * Quotation Review. NEVER treat a live preview as an immutable Final price.
 * Stored historical versions must be read from saved quote/version snapshots.
 */
import type { QuoteDraft } from "@/lib/wizard/types";
import type { SavedRateSheetRow } from "@/lib/quotes-store";
import type { SourceReferencePackagePrice } from "@/lib/pdf-reference-package-prices";
import type { useDB } from "@/lib/mock-store";
import { buildSavedQuote } from "@/lib/wizard/build-saved-quote";

type DB = ReturnType<typeof useDB>;
export type SavedBrochurePricePreview = {
  prices: SourceReferencePackagePrice[];
  warnings: string[];
  sourceProgrammeId: string;
  sourceProgramme: string;
  sourceRoutingDays: number;
  sourceValidity: { from: string; till: string } | null;
};

/** No approximation, interpolation, fallback to option A, or price recomputation
 * inside this transform: values come verbatim from saved quote rate_sheet_rows.
 */
export function sourcePricesFromSavedRateRows(
  rows: readonly SavedRateSheetRow[],
): SourceReferencePackagePrice[] {
  const result: SourceReferencePackagePrice[] = [];
  const seen = new Set<string>();
  const sharing: Array<["single" | "double" | "triple" | "quad", "Single" | "Double" | "Triple" | "Quad"]> = [
    ["single", "Single"], ["double", "Double"], ["triple", "Triple"], ["quad", "Quad"],
  ];
  for (const row of rows) {
    if (!["A", "B", "C", "D"].includes(row.option_key) ||
        !Number.isInteger(row.pax) || row.pax < 1 || !row.vehicle?.trim()) continue;
    for (const [key, occupancy] of sharing) {
      const value = row[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
      const identity = [row.option_key, row.pax, row.vehicle.trim(), row.transport_variation_id || "", occupancy, row.brochure_validity_from || "", row.brochure_validity_till || ""].join("|");
      // Distinct transport variation and validity bands are NOT collapsed.
      if (seen.has(identity)) continue;
      seen.add(identity);
      result.push({
        source: "CRM Saved Brochure Costing",
        category: "Package",
        item: `${row.option_label} · ${occupancy}`,
        option: row.option_key as "A" | "B" | "C" | "D",
        hotelCategory: row.option_label,
        occupancy,
        vehicle: row.vehicle,
        transportVariationId: row.transport_variation_id || "",
        validityFrom: row.brochure_validity_from || "",
        validityTill: row.brochure_validity_till || "",
        pax: row.pax,
        priceBasis: `${row.vehicle} · ${row.pax} pax · ${occupancy} · selling per person`,
        sellingPrice: value,
        currency: "INR",
        verified: false,
        publishingEligible: false,
        sourcePage: 0,
      });
    }
  }
  return result;
}

/** No PDF upload. This asks the exact CRM quotation engine for its present
 * preview of the source's saved draft (not a Final/revision and no storage write).
 */
export function previewSavedBrochureCostingPrices(
  draft: QuoteDraft,
  db: DB,
): SavedBrochurePricePreview {
  if (draft.query_type !== "Brochure" || !Array.isArray(draft.routing) ||
      !draft.routing.some(day => day.day > 0 && !day.is_day_zero))
    throw new Error("Selected source has no saved Brochure routing; cannot show its package prices.");
  const preview = buildSavedQuote(draft, db, "Brochure preview (not Final)", undefined, { preview: true });
  // The same rate sheet used by the Final Quotation Review is the only source.
  const prices = sourcePricesFromSavedRateRows(preview.rate_sheet_rows || []);
  const warnings: string[] = [];
  if (!prices.length) warnings.push("This saved Brochure currently produces no available selling-price rows. Review the original costing hotel/transport rates.");
  if (draft.has_dates === false && (!draft.brochure_validity_from || !draft.brochure_validity_till))
    warnings.push("Selling validity pending. These figures are a current draft calculation, NOT a saved approved rate/version.");
  else warnings.push("Current reference calculation from the saved Brochure selections. If hotel/transport masters changed since the original review, values may differ; verify against the costing before finalisation.");
  return {
    prices,
    warnings,
    sourceProgrammeId: draft.program_id || "",
    sourceProgramme: draft.program_name,
    sourceRoutingDays: draft.routing.filter(day => day.day > 0 && !day.is_day_zero).length,
    sourceValidity: draft.brochure_validity_from && draft.brochure_validity_till ? { from: draft.brochure_validity_from, till: draft.brochure_validity_till } : null,
  };
}
