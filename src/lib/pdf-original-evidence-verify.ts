/** Same-file verification for an attached or browser-restored ORIGINAL PDF.
 * Never creates a Programme, Brochure approval, or an implied selling rate.
 */
import type { ItineraryRecord } from "@/lib/itineraries-store";

type PdfReviewComparable = Pick<Partial<ItineraryRecord>,
  "title" | "nights" | "daysCount" | "days" | "sourcePricing" | "importIdentity">;

const priceIdentity = (rows: readonly unknown[]): string =>
  rows
    .filter((raw): raw is { category: string; item?: string; priceBasis?: string;
      sellingPrice: number; currency?: string } =>
      !!raw && typeof raw === "object" && "category" in raw &&
      raw.category === "Package" &&
      "sellingPrice" in raw && typeof raw.sellingPrice === "number")
    .map((row) => [
      row.item || "", row.priceBasis || "", row.sellingPrice, row.currency || "",
    ].join("|"))
    .sort()
    .join("\n");

/** A restored/selected file must match the existing draft BEFORE its bytes can
 * be sent to the protected persistence endpoint. The server independently
 * checks its SHA-256 against immutable Brochure provenance. */
export function assertOriginalReviewMatchesItinerary(
  original: PdfReviewComparable,
  record: ItineraryRecord,
): void {
  if (!record.importIdentity?.startsWith("crm-pdf-review:") ||
      !original.importIdentity || record.importIdentity !== original.importIdentity)
    throw new Error("This original PDF belongs to a different CRM quotation review.");
  if (original.title?.trim() !== record.title.trim() ||
      original.nights !== record.nights ||
      original.daysCount !== record.daysCount ||
      original.days?.map(day => day.route).join("|") !== record.days.map(day => day.route).join("|"))
    throw new Error("This PDF does not match the saved itinerary title, duration, and day-wise route.");
  const originalPrices = priceIdentity(original.sourcePricing || []);
  const savedPrices = priceIdentity(record.sourcePricing || []);
  if (!originalPrices || originalPrices !== savedPrices)
    throw new Error("Original PDF prices differ from this draft's reviewed selling rates. Import a matching PDF before submitting.");
}

export function assertOriginalPdfFile(file: File): void {
  if (file.size < 100 || file.size > 15 * 1024 * 1024 ||
      (file.type && file.type !== "application/pdf"))
    throw new Error("Select the original CRM Brochure PDF (100 bytes–15 MB).");
}
