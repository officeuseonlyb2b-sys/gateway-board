import assert from "node:assert/strict";
import fs from "node:fs/promises";

const preview = await fs.readFile("src/components/quotation/CustomerQuotationPreview.tsx", "utf8");
const review = await fs.readFile("src/components/quotation/PackageStandardCostingReview.tsx", "utf8");
const notes = await fs.readFile("src/components/quotation/ConsolidatedNotesPreview.tsx", "utf8");
const matrix = await fs.readFile("src/components/quotation/CommercialPackageMatrix.tsx", "utf8");
const landReview = await fs.readFile("src/components/quotation/LandDaywiseReview.tsx", "utf8");
const styles = await fs.readFile("src/styles.css", "utf8");

const printCssStart = styles.indexOf("/* -------- Quote print / PDF CSS -------- */");
const printCssEnd = styles.indexOf("/* -------- Costing / Rate Sheet landscape print -------- */");
assert.ok(printCssStart >= 0 && printCssEnd > printCssStart, "Quotation print CSS boundaries exist.");
const printCss = styles.slice(printCssStart, printCssEnd);

const printStart = preview.indexOf("function printPreview(");
const printEnd = preview.indexOf("/** Step 10", printStart);
assert.ok(printStart >= 0 && printEnd > printStart, "Step 10 print handler exists.");
const printHandler = preview.slice(printStart, printEnd);
assert.match(printHandler, /window\.print\(\)/, "Print handler invokes the browser print UI.");
assert.doesNotMatch(printHandler, /\bawait\b|setTimeout\s*\(/, "Print activation is synchronous and cleanup is not timer-based.");
assert.match(printHandler, /addEventListener\("afterprint", cleanup/, "Print classes remain until afterprint.");
assert.match(printHandler, /quote-print-hidden-sibling/, "Only sibling branches are hidden during print.");
assert.match(preview, /<div ref=\{printTargetRef\} className="quote-print-target bg-white">\s*<FinalCostingWorkspace[\s\S]*?<ConsolidatedNotesPreview draft=\{draft\} \/>\s*<\/div>/, "Existing live Notes component follows the review inside the visible print target.");

assert.match(printCss, /\.quote-print-hidden-sibling\s*\{\s*display:\s*none\s*!important;/, "Print hides marked siblings only.");
assert.match(printCss, /\.quote-print-ancestor[\s\S]*?visibility:\s*visible\s*!important;/, "The target ancestor chain is displayed and visible.");
assert.match(printCss, /\.quote-print-target-active\s*,\s*body\.quote-viewer-open \.quote-print-target-active \*\s*\{\s*visibility:\s*visible\s*!important;/, "The print target and every descendant are explicitly visible.");
assert.doesNotMatch(printCss, /#root|:has\s*\(|visibility:\s*hidden|zoom\s*:/, "Print isolation has no root assumption, :has(), visibility hiding, or page zoom.");
assert.doesNotMatch(printCss, /body\.quote-viewer-open\s+\*\s*\{\s*display:\s*none/, "Quotation printing does not globally hide document descendants.");
assert.match(matrix, /data-print-matrix=\{rows\.length \? "populated" : "empty"\}/, "Matrix exposes row presence for print only.");
assert.match(matrix, /<span className="print-pdf-hide">Transport variation × actual Pax → common Land Cost PP → option-wise Lunch, Dinner, Accommodation and Package Price PP<\/span>/, "The specified matrix helper is marked for PDF-only suppression.");
assert.match(matrix, /<span className="print-pdf-hide">Standard: common Land PP \+ option Lunch PP \+ Dinner PP \+ relevant SGL\/DBL\/TRP Accommodation PP\.<\/span>/, "The Standard matrix explanation is marked for PDF-only suppression.");
assert.match(printCss, /\.print-pdf-hide,[\s\S]*?\[data-print-matrix="empty"\]\s*\{\s*display:\s*none\s*!important;/, "Print suppresses specified helper copy and an unpopulated matrix only.");
assert.match(printCss, /\.print-land-review \.land-review-table-wrapper > div:first-child\s*\{[\s\S]*?break-after:\s*avoid-page\s*!important;/, "Land table heading is kept with the table start.");
assert.match(printCss, /\.quote-print-target-active table\s*\{[\s\S]*?break-inside:\s*auto\s*!important;[\s\S]*?page-break-inside:\s*auto\s*!important;/, "Large tables are allowed to split across pages.");
assert.match(printCss, /\.quote-print-target-active thead\s*\{\s*display:\s*table-header-group\s*!important;/, "Column headings repeat when tables continue on another page.");
assert.match(landReview, /className="land-review-table-wrapper overflow-hidden/, "Land table heading and scroll wrapper share a single panel.");

const sectionClasses = [
  "print-review-intro",
  "print-commercial-matrix-page",
  "print-land-review",
  "print-accommodation-section",
  "print-meals-section",
];
const sectionPositions = sectionClasses.map((className) => review.indexOf(className));
assert.ok(sectionPositions.every((position) => position >= 0), "All Step 10 review section wrappers exist.");
assert.deepEqual(sectionPositions, [...sectionPositions].sort((a, b) => a - b), "Review sections remain in the requested order before Notes.");
for (const content of ["Final Consolidated Notes", "Inclusions", "Exclusions", "Optionals / Supplements", "Review Required Before Quotation", "Please Note"]) {
  assert.ok(notes.includes(content), `Existing Notes markup retains ${content}.`);
}

console.log("Quotation print contract passed: actual-root-safe isolation, synchronous print activation, review order, and live Notes presence.");
