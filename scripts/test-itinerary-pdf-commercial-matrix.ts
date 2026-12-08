import assert from "node:assert/strict";
import { isCompactMatrixBrochurePdf, parseCompactMatrixBrochurePdf } from "../src/lib/itinerary-costing-pdf-matrix";
import { parseBrochureCostingPdfFragments, type PdfQuoteFragment } from "../src/lib/itinerary-costing-pdf";

const fragments: PdfQuoteFragment[] = [];
const put = (page: number, x: number, y: number, text: string) => fragments.push({ page, x, y, text });

// Compact 3-page Standard Hotel Mode print, not the older 7-page review.
put(1, 25, 36, "Final Quotation Review");
put(1, 26, 58, "1. Trip Information");
put(1, 26, 93, "2. Commercial Package Matrix");
put(1, 23, 104, "Brochure Rate");
put(1, 26, 363, "2. Land Services — Pricing & Selection Review");
put(1, 29, 385, "A. Day-wise Land Services Pricing Review (View Only)");
put(1, 290, 76, "Mahakaal Darshan");
put(1, 158, 76, "Draft");
put(1, 556, 76, "1 Nights / 2 Days");
put(1, 688, 76, "1–20 Pax · Brochure");
put(1, 25, 83, "Routing: Ujjain → Indore · Tour type: Brochure");

put(1, 27, 408, "1");
put(1, 74, 408, "Indore → Ujjain");
put(1, 149, 408, "Ujjain");
put(1, 190, 408, "HDCT + Aarti");
put(1, 27, 414, "2");
put(1, 74, 414, "Ujjain → Indore");
put(1, 149, 414, "Indore");
put(1, 190, 414, "PM HDCT + Dep");
put(1, 27, 502, "Day 1");
put(1, 137, 503, "Ujjain");
put(1, 191, 503, "Varay Express");
put(1, 348, 503, "Perfectstayz Premium Shree Narayana");
put(1, 504, 503, "Playotel Premier Ujjain");
put(1, 660, 503, "Varay Grande");
put(1, 27, 512, "Day 2");
put(1, 137, 512, "Indore");

put(1, 24, 129, "AC Sedan (Swift Dzire / Etios)");
put(1, 121, 131.4, "1");
put(1, 25, 134, "Departures 2026-11-02 – 2027-03-31");
const priceColumns: Array<[number, number]> = [
  [352,10626],[372,9471],[390,9471],
  [491,11088],[511,9846],[529,9683],
  [631,12185],[648.9,10453],[667,10222],
  [770.4,13687],[788.2,11261],[806.1,10953],
];
for (const [x, amount] of priceColumns) {
  // Actual PDF.js may put the rupee glyph and numeric amount into separate
  // fragments. This failed the previous synthetic-only test coverage.
  put(1, x, 131.4, "₹");
  put(1, x + 1.1, 131.4, amount.toLocaleString("en-IN"));
}
// Regression: the printed matrix has 23 vehicle/pax rows, each with 12
// final per-person package values. Supply fragmented glyphs in every row.
for (let row = 1; row < 23; row++) {
  const y = 131.4 + row * 9.6;
  put(1, 121, y, String((row % 20) + 1));
  put(1, 24, y - 2.4, row < 4 ? "AC Sedan" : "AC Innova Crysta");
  for (let col = 0; col < priceColumns.length; col++) {
    put(1, priceColumns[col][0], y, "₹");
    put(1, priceColumns[col][0] + 1.1, y, (12000 + row * 100 + col * 11).toLocaleString("en-IN"));
  }
}
put(1, 255, 438, "Final Total");
for (const [x, amount] of [[321,3465],[383,4043],[444,4620],[506,4620],[567,5198],[628,5775]])
  put(1, x, 438, "₹" + amount.toLocaleString("en-IN"));
put(1, 54, 461.4, "Water");
put(1, 807, 461.4, "₹231");

put(2, 66, 302, "CP");
put(2, 29, 63.6, "Option A · Single (SGL)");
put(2, 802, 65.4, "₹2,310");
put(2, 29, 73.2, "Option A · Double (DBL)");
put(2, 803, 75, "₹1,155");
put(2, 39, 418, "Accommodation for a total of 1 nights at the proposed hotels");
put(2, 434, 418, "Airfare and train fare.");

put(3, 39, 69, "Option A – Day 1 · Ujjain — Optional Lunch at Varay Express");
put(3, 43, 239, "Option A – Optional meals have a zero selling total; verify pricing.");
put(3, 39, 309, "Currency & Pricing: Indian Rupees.");

assert(isCompactMatrixBrochurePdf(fragments));
const parsed = parseBrochureCostingPdfFragments(fragments, "New Brochure Costing1.pdf");
assert.equal(parsed.data.title, "Mahakaal Darshan");
assert.equal(parsed.data.nights, 1);
assert.equal(parsed.data.daysCount, 2);
assert.equal(parsed.data.startCity, "Indore");
assert.equal(parsed.data.endCity, "Indore");
assert.equal(parsed.data.days?.length, 2);
assert.equal(parsed.data.days?.[0]?.route, "Indore → Ujjain");
assert.equal(parsed.data.days?.[1]?.route, "Ujjain → Indore");
assert.equal(parsed.data.days?.[0]?.overnightCity, "Ujjain");
assert.equal(parsed.data.days?.[1]?.overnightCity, "");
assert.equal(parsed.data.days?.[0]?.meals, "CP");
assert(parsed.data.days?.[0]?.hotelNotes.includes("Varay Express"));
assert(parsed.data.importIdentity?.startsWith("crm-pdf-review:draft-"));
assert(parsed.warnings.some((warning) => warning.includes("Draft")));
assert(parsed.warnings.some((warning) => warning.includes("headline routing differs")));

const prices = parsed.data.sourcePricing as Array<{ category:string; item:string; priceBasis:string; sellingPrice:number; verified:boolean; publishingEligible:boolean }>;
const rate = (name: string, category = "Package") => prices.find((item) => item.category === category && item.item.includes(name));
assert.equal(prices.filter((item) => item.category === "Package").length, 276, "23 rows × 4 hotel options × 3 occupancies must be extracted");
assert.equal(rate("Excellent Budget · Single")?.sellingPrice, 10626);
assert.equal(rate("Excellent Budget · Double")?.sellingPrice, 9471);
assert.equal(rate("3 Star · Double")?.sellingPrice, 9846);
assert.equal(rate("3 Star Deluxe · Double")?.sellingPrice, 10453);
assert.equal(rate("3 Star Deluxe · Triple")?.sellingPrice, 10222);
assert.equal(rate("4 Star · Double")?.sellingPrice, 11261);
assert.equal(rate("4 Star · Triple")?.sellingPrice, 10953);
assert.equal(rate("Single (SGL)", "Accommodation")?.sellingPrice, 2310);
assert.equal(rate("Double (DBL)", "Accommodation")?.sellingPrice, 1155);
assert.equal(rate("Water", "Miscellaneous")?.sellingPrice, 231);
assert(prices.every((item) => item.sellingPrice > 0 && item.verified === false && item.publishingEligible === false));
assert(prices.every((item) => item.priceBasis.indexOf("supplier cost") === -1));
const bad = fragments.filter((part) => !(part.page === 1 && part.x === 27 && part.text === "2"));
assert.throws(() => parseCompactMatrixBrochurePdf(bad, "missing-day.pdf"), /Day-wise Land Services rows are incomplete/);
assert(!isCompactMatrixBrochurePdf(fragments.filter((part) => part.text !== "2. Commercial Package Matrix")));
console.log("PASS: 3-page CRM Commercial Matrix PDF imports day routes, accommodation options and final per-person prices as review-only evidence.");
