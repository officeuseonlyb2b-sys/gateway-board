/**
 * Run against the exact local PDF used in the browser:
 *   npx tsx scripts/test-itinerary-pdf-real-file.ts "C:\path\New Brochure Costing1.pdf" 276
 *
 * Uses PDF.js (same extractor as CRM), not synthetic text or screenshots.
 * Read-only: does not save Programme, Costing, or publish to Portal.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseBrochureCostingPdfFragments, type PdfQuoteFragment } from "../src/lib/itinerary-costing-pdf";
import { isCompactMatrixBrochurePdf } from "../src/lib/itinerary-costing-pdf-matrix";

const filename = process.argv[2];
if (!filename) {
  console.error("Usage: npx tsx scripts/test-itinerary-pdf-real-file.ts <PDF file path> [expected package-price rows]");
  process.exit(2);
}
const input = await readFile(filename);
if (!input.subarray(0, 5).toString("ascii").startsWith("%PDF-"))
  throw new Error("Selected file is not a readable PDF.");
// Legacy build is intended for Node.js and exposes the same text item geometry
// as the browser importer, including PDF fragments split across text runs.
const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
const doc = await getDocument({
  data: new Uint8Array(input),
  isEvalSupported: false,
  useSystemFonts: true,
  disableFontFace: true,
}).promise;
const fragments: PdfQuoteFragment[] = [];
try {
  for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
    const page = await doc.getPage(pageNo);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    for (const part of content.items) {
      if (!("str" in part) || !part.str?.trim()) continue;
      fragments.push({
        page: pageNo,
        x: part.transform[4],
        y: viewport.height - part.transform[5],
        text: part.str,
      });
    }
  }
  const pageOne = fragments.filter((f) => f.page === 1);
  const headings = pageOne
    .filter((f) => f.y >= 22 && f.y < 120 && f.x >= 14 && f.x < 205)
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((f) => f.text)
    .join("")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
  console.log("PDF.js pages:", doc.numPages, "| fragments:", fragments.length);
  console.log("Matrix header:", headings.includes("commercialpackagematrix") ? "FOUND" : "NOT FOUND");
  assert.equal(isCompactMatrixBrochurePdf(fragments), true,
    "The actual PDF was not recognized as a 3-page commercial matrix.");
  const parsed = parseBrochureCostingPdfFragments(fragments, filename);
  const prices = (parsed.data.sourcePricing ?? []) as Array<{
    category: string; item: string; priceBasis: string; sellingPrice: number;
    verified: boolean; publishingEligible: boolean;
  }>;
  const packagePrices = prices.filter((item) => item.category === "Package");
  console.log("Programme:", parsed.data.title);
  console.log("Duration:", parsed.data.nights, "nights /", parsed.data.daysCount, "days");
  console.log("Days:", (parsed.data.days ?? []).map((d) => d.route).join(" | "));
  console.log("Package selling-price rows:", packagePrices.length);
  console.log("Hotel options:", [...new Set(packagePrices.map((p) => p.item.split(" · ").slice(0, 2).join(" · ")))].join(", "));
  if (process.argv[3] && packagePrices.length !== Number(process.argv[3])) {
    // Only diagnostic geometry for the pricing matrix, not sensitive approval data.
    // This makes incomplete real-PDF extraction actionable instead of generating
    // another synthetic-only PASS.
    const pax = pageOne.filter((f) =>
      f.x >= 115 && f.x < 133 && f.y >= 126 && f.y < 355);
    console.error("DIAGNOSTIC pax-cell fragments:", pax.length,
      JSON.stringify(pax.slice(0, 6).map((f) => [Math.round(f.x * 10) / 10, Math.round(f.y * 10) / 10, f.text])));
    const firstPax = pax.find((f) => /^\\d{1,2}$/.test(f.text.trim()));
    const y = firstPax?.y ?? 131.4;
    const vehicle = pageOne.filter((f) =>
      f.x >= 23 && f.x < 112 && Math.abs(f.y - y) <= 5.2);
    const firstPrice = pageOne.filter((f) =>
      f.x >= 348 && f.x < 406 && Math.abs(f.y - y) <= 3.5);
    console.error("DIAGNOSTIC first vehicle fragments:",
      JSON.stringify(vehicle.slice(0, 14).map((f) => [Math.round(f.x * 10) / 10, Math.round(f.y * 10) / 10, f.text])));
    console.error("DIAGNOSTIC first package-price fragments:",
      JSON.stringify(firstPrice.slice(0, 18).map((f) => [Math.round(f.x * 10) / 10, Math.round(f.y * 10) / 10, f.text])));
  }
  if (process.argv[3]) assert.equal(packagePrices.length, Number(process.argv[3]),
    "Actual PDF.js price-matrix count differs; see the row/column diagnostic immediately above. Do not publish incomplete prices.");
  assert.equal(parsed.data.title, "Mahakaal Darshan");
  assert.equal(parsed.data.nights, 1);
  assert.equal(parsed.data.daysCount, 2);
  assert.equal(parsed.data.days?.[0]?.route, "Indore → Ujjain");
  assert.equal(parsed.data.days?.[1]?.route, "Ujjain → Indore");
  assert(packagePrices.every((p) => p.sellingPrice > 0 && p.verified === false && p.publishingEligible === false));
  assert(packagePrices.length >= 12, "Missing package-price matrix despite detected layout.");
  console.log("PASS: Actual PDF.js import selected correct parser and retained unapproved package selling prices.");
} finally {
  await doc.destroy();
}
