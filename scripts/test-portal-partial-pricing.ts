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
// Hotel categories are name-addressed, not position-addressed: the public
// projection now includes Excellent Budget and 3 Star Deluxe as well.
const categoryByName = (payload: typeof partialPayload, category: string) =>
  payload.pricingAvailability.hotelCategories.find(item => item.category === category);
assert.equal(categoryByName(partialPayload, "3 Star")?.available, true);
assert.equal(categoryByName(partialPayload, "3 Star")?.label, "Price available after agent verification");
for (const category of ["Excellent Budget", "3 Star Deluxe", "4 Star", "5 Star"]) {
  assert.deepEqual(categoryByName(partialPayload, category), {
    category, available: false, label: "Price Not Available",
  });
}
// Never let a missing hotel category inherit another category's price.
const deluxeBrochure = {
  ...baseBrochure,
  scenarios: [{...partialBrochure.scenarios[0], id: "rate-deluxe", hotel_category: "Option C · 3 Star Deluxe"}],
};
const deluxePayload = publicPayload({brochure:deluxeBrochure,itinerary,banner},
  {url:"https://example.com/banner.png",bucket:"public",path:"image",version:"1"});
assert.equal(categoryByName(deluxePayload, "3 Star Deluxe")?.available, true);
assert.equal(categoryByName(deluxePayload, "3 Star")?.available, false);
assert(!JSON.stringify(partialPayload).includes("18500"));
assert(snapshotErrors({...partialBrochure,scenarios:[{...partialBrochure.scenarios[0],price_per_person:0}]}).length>0);
assert(snapshotErrors({...partialBrochure,validation_errors:["invalid rate source"]}).length>0);
assert(validationErrors({brochure:partialBrochure,itinerary:{...itinerary,programmeId:"different"},banner}).length>0);
console.log("PASS: missing hotel prices are unavailable, verified scenarios remain private, bad prices and identity changes blocked.");
