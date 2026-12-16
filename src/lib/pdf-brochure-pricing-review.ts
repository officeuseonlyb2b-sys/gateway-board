/**
 * Converts only explicit PDF final-per-person PACKAGE rows into unapproved
 * Brochure review scenarios. Never generates a price for a missing row,
 * and never substitutes guide/transport/supplier totals for a package price.
 */
import type { ItineraryRecord } from "@/lib/itineraries-store";
import type { BrochureScenario, BrochureVersion } from "@/lib/brochures-store";

type RawPdfPrice = {
  category?: unknown;
  item?: unknown;
  priceBasis?: unknown;
  sellingPrice?: unknown;
  currency?: unknown;
  publishingEligible?: unknown;
  verified?: unknown;
};
export type PdfPricingReview = {
  scenarios: BrochureScenario[];
  validityFrom: string;
  validityTill: string;
  paxMin: number;
  paxMax: number;
  hotelCategories: string[];
  transportOptions: string[];
  warnings: string[];
};

const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const isoDate = (value: string) => /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(new Date(value + "T00:00:00Z").getTime());
const roomType: Record<string, BrochureScenario["occupancy"]> = {
  Single: "Single Sharing",
  Double: "Twin Sharing",
  Triple: "Triple Sharing",
};

export function preparePdfBrochurePricingReview(record: ItineraryRecord): PdfPricingReview {
  if (!record.importIdentity?.startsWith("crm-pdf-review:"))
    throw new Error("A CRM quotation-review PDF is required.");
  if (!record.programmeId || !record.routingFingerprint || record.cloudSyncStatus !== "Cloud Synced")
    throw new Error("Review and Cloud-sync the canonical Programme routing before preparing its Brochure prices.");
  const rows = (record.sourcePricing || []) as RawPdfPrice[];
  const warnings: string[] = [];
  const scenarios: BrochureScenario[] = [];
  const fingerprints = new Set<string>();
  const periods = new Set<string>();
  for (const row of rows) {
    if (row.category !== "Package") continue;
    if (typeof row.item !== "string" || typeof row.priceBasis !== "string") {
      warnings.push("One package price is missing its printed option or applicability basis.");
      continue;
    }
    const item = row.item.match(/^Option\s+([A-Z])\s*·\s*(.*?)\s*·\s*(Single|Double|Triple)$/i);
    const basis = row.priceBasis.match(/^(.*?)\s*·\s*(\d{1,3})\s+pax\s*·\s*(20\d{2}-\d\d-\d\d)\s+to\s+(20\d{2}-\d\d-\d\d)\s*·\s*per person$/i);
    const price = typeof row.sellingPrice === "number" ? row.sellingPrice : NaN;
    if (!item || !basis || !Number.isFinite(price) || price <= 0 || row.currency !== "INR" ||
        !isoDate(basis[3]) || !isoDate(basis[4]) || basis[4] < basis[3]) {
      warnings.push("Unusable printed package price: " + row.item);
      continue;
    }
    const hotel = item[2].trim();
    const transport = basis[1].trim();
    const pax = Number(basis[2]);
    if (!hotel || !transport || !Number.isInteger(pax) || pax < 1) {
      warnings.push("Package option has incomplete hotel, vehicle, or pax details: " + row.item);
      continue;
    }
    const occupancy = roomType[item[3][0].toUpperCase() + item[3].slice(1).toLowerCase()];
    const identity = [item[1], hotel.toLowerCase(), transport.toLowerCase(), pax, occupancy, basis[3], basis[4]].join("|");
    if (fingerprints.has(identity)) {
      warnings.push("Duplicate package-price combination was skipped: " + row.item + " · " + pax + " pax");
      continue;
    }
    fingerprints.add(identity);
    periods.add(basis[3] + "|" + basis[4]);
    scenarios.push({
      id: "pdf-" + slug(identity).slice(0, 180),
      pax,
      hotel_category: hotel,
      accommodation_option_id: "pdf-" + item[1].toLowerCase() + "-" + slug(hotel),
      transport,
      transport_variation_id: "pdf-" + slug(transport),
      validity_from: basis[3],
      validity_till: basis[4],
      occupancy,
      price_per_person: price,
      group_total: Math.round(price * pax * 100) / 100,
      currency: "INR",
    });
  }
  if (!scenarios.length)
    throw new Error("No usable final per-person package prices were found in the PDF.");
  if (periods.size !== 1)
    throw new Error("Multiple printed validity periods were found. Review them in Brochure Costing before submission.");
  const [validityFrom, validityTill] = [...periods][0].split("|");
  const categories = [...new Set(scenarios.map((row) => row.hotel_category))].sort();
  const vehicles = [...new Set(scenarios.map((row) => row.transport))].sort();
  const counts = new Map<string, number>();
  for (const scenario of scenarios) {
    const key = [scenario.pax, scenario.transport].join("|");
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const [combination, count] of counts)
    if (count < categories.length * 3)
      warnings.push("Partial hotel/occupancy coverage for " + combination + ": " + count + " of " + (categories.length * 3) + " values. Missing = Price Not Available.");
  return {
    scenarios,
    validityFrom, validityTill,
    paxMin: Math.min(...scenarios.map((item) => item.pax)),
    paxMax: Math.max(...scenarios.map((item) => item.pax)),
    hotelCategories: categories, transportOptions: vehicles,
    warnings: [...new Set(warnings)],
  };
}

/** Build a reviewable IMMUTABLE pricing candidate. This is not persisted and
 * cannot be used for Portal publication until the protected Edge Function
 * verifies the original file, and a separate approver approves its snapshot. */
export function createPdfBrochureReviewCandidate(
  record: ItineraryRecord,
  sha256: string,
  reviewerName: string,
): BrochureVersion {
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Original PDF source SHA-256 is invalid.");
  const prices = preparePdfBrochurePricingReview(record);
  const at = new Date().toISOString();
  if (!record.programmeCode.trim()) throw new Error("The saved Programme Code is required.");
  return {
    id: crypto.randomUUID(),
    brochure_id: crypto.randomUUID(),
    version: 1,
    status: "Ready for Review",
    source_kind: "Reviewed PDF",
    source_quote_id: "pdf:sha256:" + sha256,
    source_quote_hash: sha256,
    programme_id: record.programmeId,
    programme_code: record.programmeCode,
    programme_name: record.programmeName || record.title,
    name: record.title + " · Reviewed PDF Pricing",
    days_nights: String(record.daysCount) + "D / " + String(record.nights) + "N",
    pax_min: prices.paxMin,
    pax_max: prices.paxMax,
    validity_from: prices.validityFrom,
    validity_till: prices.validityTill,
    route_fingerprint: record.routingFingerprint,
    scenarios: prices.scenarios,
    validation_errors: [],
    coverage_warnings: prices.warnings,
    created_at: at,
    updated_at: at,
    created_by: reviewerName,
  };
}
