import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseBrochureCostingPdfFragments, type PdfQuoteFragment } from "../src/lib/itinerary-costing-pdf";
import { preparePdfBrochurePricingReview, createPdfBrochureReviewCandidate } from "../src/lib/pdf-brochure-pricing-review";
import type { ItineraryRecord } from "../src/lib/itineraries-store";

const filename = process.argv[2];
if (!filename) throw new Error('Usage: npx tsx scripts/test-pdf-authoritative-review-from-real-file.ts "<original PDF path>"');
const bytes = await readFile(filename);
const doc = await getDocument({data:new Uint8Array(bytes),disableFontFace:true,useSystemFonts:true,isEvalSupported:false}).promise;
const fragments: PdfQuoteFragment[] = [];
try {
  for (let pageNo=1; pageNo<=doc.numPages; pageNo++) {
    const page=await doc.getPage(pageNo);
    const viewport=page.getViewport({scale:1});
    const contents=await page.getTextContent();
    for (const item of contents.items) {
      if (!("str" in item) || !item.str?.trim()) continue;
      fragments.push({page:pageNo,x:item.transform[4],y:viewport.height-item.transform[5],text:item.str});
    }
  }
} finally { await doc.destroy(); }
const parsed = parseBrochureCostingPdfFragments(fragments,filename);
const record = {
  ...parsed.data,
  programmeId:"verified-programme-uuid",
  programmeCode:"EMP-UJJ-1N2D",
  programmeName:parsed.data.title,
  routingFingerprint:"verified-route-hash-123456789",
  cloudSyncStatus:"Cloud Synced",
} as ItineraryRecord;
const priceReview = preparePdfBrochurePricingReview(record);
assert.equal(priceReview.scenarios.length,276,
  "Real PDF must yield all 276 final package price combinations before review");
assert.equal(priceReview.hotelCategories.length,4);
assert(priceReview.scenarios.every((scenario) => scenario.price_per_person > 0));
assert(priceReview.scenarios.some((scenario) => scenario.hotel_category==="4 Star" && scenario.occupancy==="Twin Sharing"));
const sha = await crypto.subtle.digest("SHA-256",new Uint8Array(bytes));
const sourceHash = [...new Uint8Array(sha)].map((item)=>item.toString(16).padStart(2,"0")).join("");
const candidate = createPdfBrochureReviewCandidate(record,sourceHash,"Test Operator");
assert.equal(candidate.source_quote_id,"pdf:sha256:"+sourceHash);
assert.equal(candidate.scenarios.length,276);
assert.equal(candidate.status,"Ready for Review");
console.log("PASS: REAL 3-page PDF created 276 reviewable price scenarios, with original PDF SHA-256 lineage; no approval/publishing granted.");
