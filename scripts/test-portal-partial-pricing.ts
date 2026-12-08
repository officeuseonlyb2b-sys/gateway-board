import assert from "node:assert/strict";
import { snapshotErrors, authoritativeBrochureErrors } from "../supabase/functions/_shared/portal-snapshot";
import { validationErrors, publicPayload } from "../supabase/functions/_shared/portal-publication";

const baseBrochure: Record<string, unknown> = {
 id: "fe2d6879-ea30-4e9a-89f6-638ec0a823d9",
 brochure_id: "cae95c85-870e-4f23-84eb-fb3c09eb4fa6",
 programme_id: "program-1", route_fingerprint: "route-hash",
 version: 1, status: "Ready for Review",
 source_quote_id: "source-1", source_quote_hash: "source-hash",
 validity_from: "2027-01-01", validity_till: "2027-12-31",
 scenarios: [], validation_errors: [], coverage_warnings: ["4-star hotel rates unavailable"]
};
const itinerary: Record<string, unknown> = {
 programmeId: "program-1", itineraryId: "itinerary-1", id: "itinerary-1",
 code: "EMP005", title: "Central India", route: "Indore → Ujjain",
 overview: "Five-day tour", brochureVersionId: baseBrochure.id,
 routingFingerprint: "route-hash", days: [{day:1,title:"Arrival",description:"Arrive Indore"}],
 duration: {days:5,nights:4}
};
const banner = { base64: "AA==", contentType: "image/png", name: "banner.png" };
assert.deepEqual(snapshotErrors(baseBrochure), []);
assert.deepEqual(authoritativeBrochureErrors(baseBrochure), []);
assert.deepEqual(validationErrors({brochure:baseBrochure,itinerary,banner}), []);
const basePayload = publicPayload({brochure:baseBrochure,itinerary,banner}, {url:"https://example.com/banner.png",bucket:"public",path:"image",version:"1"});
assert.equal(basePayload.pricingAvailability.status, "price-on-request");
assert(basePayload.pricingAvailability.hotelCategories.every(x=>x.available===false && x.label==="Price Not Available"));
const partialBrochure={...baseBrochure,scenarios:[{
 id:"rate-one", pax:4, hotel_category:"Option A · 3 Star", accommodation_option_id:"hotel-a",
 transport:"Innova", occupancy:"Twin Sharing", price_per_person:18500,
 validity_from:"2027-01-01",validity_till:"2027-12-31"
}]};
assert.deepEqual(snapshotErrors(partialBrochure), []);
const partialPayload=publicPayload({brochure:partialBrochure,itinerary,banner},{url:"https://example.com/banner.png",bucket:"public",path:"image",version:"1"});
assert.equal(partialPayload.pricingAvailability.hotelCategories[0].available,true);
assert.equal(partialPayload.pricingAvailability.hotelCategories[1].label,"Price Not Available");
assert(!JSON.stringify(partialPayload).includes("18500"));
assert(snapshotErrors({...partialBrochure,scenarios:[{...partialBrochure.scenarios[0],price_per_person:0}]}).length>0);
assert(snapshotErrors({...partialBrochure,validation_errors:["invalid rate source"]}).length>0);
assert(validationErrors({brochure:partialBrochure,itinerary:{...itinerary,programmeId:"different"},banner}).length>0);
console.log("PASS: missing hotel prices are unavailable, verified scenarios remain private, bad prices and identity changes blocked.");
