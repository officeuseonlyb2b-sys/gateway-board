import assert from "node:assert/strict";
import { isCompactMatrixBrochurePdf } from "../src/lib/itinerary-costing-pdf-matrix";
import { parseBrochureCostingPdfFragments, type PdfQuoteFragment } from "../src/lib/itinerary-costing-pdf";

const header: PdfQuoteFragment[] = [
  { page: 1, x: 25, y: 38, text: "Final Quotation Review" },
  { page: 1, x: 25, y: 44, text: "Package · Standard Hotel Mode · Land, accommodation and included meals" },
  { page: 1, x: 25, y: 60, text: "1. Trip Information" },
  { page: 1, x: 25, y: 95, text: "2." },
  // PDF.js may fragment a word into one fragment per letter.
  ...Array.from("Commercial").map((letter, index) => ({ page: 1, x: 31 + index * 1.4, y: 95, text: letter })),
  { page: 1, x: 61, y: 95, text: "Package" },
  { page: 1, x: 84, y: 95, text: "Matrix" },
  { page: 1, x: 26, y: 103, text: "Accommodation source: Brochure Rate" },
  { page: 1, x: 29, y: 363, text: "2. Land Services — Pricing & Selection Review" },
  { page: 1, x: 29, y: 385, text: "A. Day-wise Land Services Pricing Review (View Only)" },
  { page: 3, x: 25, y: 320, text: "Please Note" },
];
assert.equal(isCompactMatrixBrochurePdf(header), true, "Fragmented 3-page matrix must be detected");
assert.equal(isCompactMatrixBrochurePdf(header.filter((f) => f.y !== 95)), true,
  "A three-page Standard Hotel Mode with page-one Land Services must be recognized even without the exact Matrix caption");
assert.throws(() => parseBrochureCostingPdfFragments(header,"incomplete.pdf"),
  /commercial matrix is readable, but Programme or Duration could not be verified/i,
  "Incomplete compact PDFs must fail in the compact parser, never with the old Page 4 meals-table message");
const oldLayout: PdfQuoteFragment[] = [
  { page: 1, x: 25, y: 38, text: "Final Quotation Review" },
  { page: 1, x: 25, y: 44, text: "Package · Standard Hotel Mode" },
  { page: 1, x: 25, y: 60, text: "1. Trip Information" },
  { page: 7, x: 25, y: 100, text: "B2B Brochure" },
];
assert.equal(isCompactMatrixBrochurePdf(oldLayout), false, "Seven-page format must still use legacy importer");
assert.equal(isCompactMatrixBrochurePdf([]), false, "Empty file is not a matrix");
console.log("PASS: Fragmented PDF.js headings select the compact matrix before the legacy page-four routing parser.");
