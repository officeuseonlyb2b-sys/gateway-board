import assert from "node:assert/strict";
import { createPdfBrochureReviewCandidate, preparePdfBrochurePricingReview } from "../src/lib/pdf-brochure-pricing-review";
import { isPortalBrochureCostingLink } from "../src/lib/itinerary-from-costing";
import type { ItineraryRecord } from "../src/lib/itineraries-store";

const makePrice = (item: string, value: number, pax: number) => ({
  source: "CRM Quotation Review PDF", category: "Package", item,
  priceBasis: "AC Sedan (Swift Dzire / Etios) · " + pax + " pax · 2026-11-02 to 2027-03-31 · per person",
  sellingPrice: value, currency: "INR", verified: false, publishingEligible: false,
});
const base = {
  id: "draft-itinerary", title: "Mahakaal Darshan", programmeId: "saved-cloud-routing",
  programmeCode: "EMP-UJJ-1N2D", programmeName: "Mahakaal Darshan",
  routingFingerprint: "verified-cloud-route-fingerprint", cloudSyncStatus: "Cloud Synced",
  nights: 1, daysCount: 2, importIdentity: "crm-pdf-review:draft-mahakaal",
  sourcePricing: [
    makePrice("Option A · Excellent Budget · Single", 10626, 1),
    makePrice("Option A · Excellent Budget · Double", 9471, 1),
    makePrice("Option A · Excellent Budget · Triple", 9471, 1),
    makePrice("Option B · 3 Star · Single", 11088, 1),
    makePrice("Option B · 3 Star · Double", 9846, 1),
    makePrice("Option B · 3 Star · Triple", 9683, 1),
    makePrice("Option C · 3 Star Deluxe · Single", 12185, 1),
    makePrice("Option C · 3 Star Deluxe · Double", 10453, 1),
    makePrice("Option C · 3 Star Deluxe · Triple", 10222, 1),
    makePrice("Option D · 4 Star · Single", 13687, 1),
    makePrice("Option D · 4 Star · Double", 11261, 1),
    makePrice("Option D · 4 Star · Triple", 10953, 1),
    {category:"Guides",item:"English guide",priceBasis:"Optional",sellingPrice:5198,currency:"INR"},
  ],
} as unknown as ItineraryRecord;
const reviewed = preparePdfBrochurePricingReview(base);
assert.equal(reviewed.scenarios.length,12);
assert.equal(reviewed.hotelCategories.length,4);
assert.equal(reviewed.paxMin,1);
assert.equal(reviewed.paxMax,1);
assert.equal(reviewed.validityFrom,"2026-11-02");
assert.equal(reviewed.validityTill,"2027-03-31");
assert(reviewed.scenarios.every((s)=>s.price_per_person>0 && s.group_total === s.pax*s.price_per_person));
const expensive=reviewed.scenarios.find((s)=>s.hotel_category==="4 Star" && s.occupancy==="Single Sharing");
assert.equal(expensive?.price_per_person,13687);
const sha="a".repeat(64);
const version=createPdfBrochureReviewCandidate(base,sha,"Test Employee");
assert.equal(version.scenarios.length,12);
assert.equal(version.source_kind,"Reviewed PDF");
assert.equal(version.source_quote_id,"pdf:sha256:"+sha);
assert.equal(version.source_quote_hash,sha);
assert.equal(version.status,"Ready for Review");
assert(!isPortalBrochureCostingLink(base,undefined,version),
  "A PDF without SERVER-verified original SHA cannot be linked for approval");
const linked={...base,sourcePdfSha256:sha,costingQuoteId:version.source_quote_id,brochureVersionId:version.id};
assert(isPortalBrochureCostingLink(linked,undefined,version),
  "Server-confirmed reviewed PDF lineage can enter independent approval (not publish)");
assert(!isPortalBrochureCostingLink({...linked,sourcePdfSha256:"b".repeat(64)},undefined,version),
  "PDF hash mismatch must invalidate Brochure eligibility");
assert(!isPortalBrochureCostingLink({...linked,routingFingerprint:"different-route"},undefined,version),
  "Programme route mismatch must invalidate Brochure eligibility");
const partial=preparePdfBrochurePricingReview({...base,sourcePricing:base.sourcePricing?.slice(0,3)});
assert.equal(partial.scenarios.length,3,"Missing hotel rates must stay missing (never zero or fabricated)");
assert.throws(()=>preparePdfBrochurePricingReview({...base,cloudSyncStatus:"Sync Failed"}),/Cloud-sync/);
assert.throws(()=>preparePdfBrochurePricingReview({...base,sourcePricing:[]} ),/No usable/);
console.log("PASS: PDF package scenario review, 4 hotel options, original-PDF lineage, partial price safety and independent approval guard.");
