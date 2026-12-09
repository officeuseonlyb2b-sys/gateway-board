import assert from "node:assert/strict";
import { assertOriginalReviewMatchesItinerary, assertOriginalPdfFile } from "../src/lib/pdf-original-evidence-verify.ts";

const rows = [
  { category: "Package", item: "Option B · 3 Star · Double", priceBasis: "TT · 12 pax · 2026-11-02 to 2027-03-31 · per person", sellingPrice: 2974, currency: "INR" },
  { category: "Package", item: "Option A · Budget · Triple", priceBasis: "TT · 12 pax · 2026-11-02 to 2027-03-31 · per person", sellingPrice: 2599, currency: "INR" },
];
const record = {
  importIdentity: "crm-pdf-review:example-123",
  title: "Mahakaal Darshan",
  nights: 1,
  daysCount: 2,
  days: [{ route: "Indore → Ujjain" }, { route: "Ujjain → Indore" }],
  sourcePricing: rows,
};
const original = structuredClone(record);
assert.doesNotThrow(() => assertOriginalReviewMatchesItinerary(original, record));
assert.doesNotThrow(() => assertOriginalReviewMatchesItinerary({
  ...original, sourcePricing: [rows[1], rows[0]],
}, record), "Order of original PDF rows alone must not change pricing identity");
function fails(change, message) {
  assert.throws(() =>
    assertOriginalReviewMatchesItinerary({ ...original, ...change }, record), message);
}
fails({ importIdentity: "crm-pdf-review:another-quote" }, /different CRM quotation/);
fails({ title: "Different Tour" }, /saved itinerary/);
fails({ daysCount: 3 }, /duration/);
fails({ days: [{ route: "Bhopal → Indore" }, ...record.days.slice(1)] }, /day-wise route/);
fails({ sourcePricing: [{ ...rows[0], sellingPrice: 99999 }, rows[1]] }, /selling rates/);
fails({ sourcePricing: [{ ...rows[0], currency: "USD" }, rows[1]] }, /selling rates/);
fails({ sourcePricing: [rows[0]] }, /selling rates/);
fails({ sourcePricing: [] }, /selling rates/);
fails({ sourcePricing: [{ ...rows[0], item: "Other Hotel" }, rows[1]] }, /selling rates/);
const validPdf = new File([new Uint8Array(120)], "same.pdf", { type: "application/pdf" });
assert.doesNotThrow(() => assertOriginalPdfFile(validPdf));
assert.throws(() => assertOriginalPdfFile(new File(["hello"], "invalid.pdf", {type:"application/pdf"})), /15 MB/);
assert.throws(() => assertOriginalPdfFile(new File([new Uint8Array(120)],"image.png",{type:"image/png"})), /CRM Brochure PDF/);
console.log("PASS: PDF original evidence matches exact quotation, route, duration, 276-style price identity; rejects wrong rate, PDF and currency.");
