import assert from "node:assert/strict";
import { exactSavedBrochuresForPdf, firstPdfCity, lastPdfCity, normalizePdfImportedRouteFields, reviewedPdfProgramme, splitPdfRouteCities } from "../src/lib/pdf-routing-review";
import type { ItineraryRecord } from "../src/lib/itineraries-store";
import { hasCompleteSavedRouting } from "../src/lib/itineraries-store";
import { programmeRoutingFingerprint } from "../src/lib/programme-routing-identity";
import type { SavedQuote } from "../src/lib/quotes-store";
import type { BrochureVersion } from "../src/lib/brochures-store";

assert.deepEqual(splitPdfRouteCities(" Indore → Ujjain → Omkareshwar "), ["Indore", "Ujjain", "Omkareshwar"]);
assert.equal(firstPdfCity("Indore → Ujjain"), "Indore");
assert.equal(lastPdfCity("Mandu → Indore"), "Indore");
const normalised = normalizePdfImportedRouteFields({
  startCity: "Indore → Ujjain", endCity: "Mandu → Indore",
  days: [{ day: 1, title: "Day 1", route: "Indore → Ujjain", cities: ["Indore → Ujjain"],
    overnightCity: "Ujjain", meals: "CP", description: "Retain this authored description",
    sightseeing: "", activities: "", hotelNotes: "" }],
});
assert.equal(normalised.startCity, "Indore");
assert.equal(normalised.endCity, "Indore");
assert.deepEqual(normalised.days?.[0].cities, ["Indore", "Ujjain"]);
assert.equal(normalised.days?.[0].description, "Retain this authored description");

const days = [
  {day:1,title:"Indore → Ujjain",route:"Indore → Ujjain",cities:["Indore → Ujjain"],overnightCity:"Ujjain",tourTitles:["HDCT"],meals:"CP",description:"",sightseeing:"",activities:"",hotelNotes:""},
  {day:2,title:"Ujjain → Omkareshwar",route:"Ujjain → Omkareshwar",cities:["Ujjain","Omkareshwar"],overnightCity:"Omkareshwar",tourTitles:[],meals:"CP",description:"",sightseeing:"",activities:"",hotelNotes:""},
  {day:3,title:"Omkareshwar → Maheshwar → Mandu",route:"Omkareshwar → Maheshwar → Mandu",cities:["Omkareshwar","Maheshwar","Mandu"],overnightCity:"Mandu",tourTitles:[],meals:"CP",description:"",sightseeing:"",activities:"",hotelNotes:""},
  {day:4,title:"Mandu → Indore",route:"Mandu → Indore",cities:["Mandu","Indore"],overnightCity:"Indore",tourTitles:[],meals:"CP",description:"",sightseeing:"",activities:"",hotelNotes:""},
  {day:5,title:"Departure",route:"Indore",cities:["Indore"],overnightCity:"",tourTitles:[],meals:"",description:"",sightseeing:"",activities:"",hotelNotes:""},
];
const base = {
  importIdentity: "crm-pdf-review:qry-3010-0429",
  id:"itinerary-a", code:"EMP005", title:"Malwa Journey", nights:4, daysCount:5,
  startCity:"Indore → Ujjain",endCity:"Indore",route:"Indore | Ujjain | Mandu | Indore",
  days, sourcePricing:[{sellingPrice: 25988,verified:false,publishingEligible:false}]
} as unknown as ItineraryRecord;
const created = reviewedPdfProgramme(base,"44444444-4444-4444-8444-444444444444","empind05");
assert.deepEqual(created.programme.inclusions, [], "Missing inclusions should be empty");
assert.deepEqual(created.programme.exclusions, [], "Missing exclusions should be empty");
const populated = reviewedPdfProgramme({...base, inclusions:["Breakfast"], exclusions:["Flights"]},"55555555-5555-4555-8555-555555555555","EMPIND11");
assert.deepEqual(populated.programme.inclusions, ["Breakfast"]);
assert.deepEqual(populated.programme.exclusions, ["Flights"]);
assert.equal(created.snapshot.startCity, "Indore");
assert.equal(created.snapshot.endCity, "Indore");
assert.equal(created.programme.routing[2].destination_city,"Mandu");
assert.deepEqual(created.programme.routing[2].intermediate_cities,["Maheshwar"]);
assert.equal(created.programme.routing[0].overnight_city,"Ujjain");
assert.equal(created.snapshot.sourceType,"manual");
assert.equal(created.snapshot.sourceQuotationId,"");
assert.equal(created.programme.code,"EMPIND05");
assert.equal(created.snapshot.routingFingerprint,programmeRoutingFingerprint(created.programme));
assert(hasCompleteSavedRouting({...base,programmeId:created.programme.id,routingSnapshot:created.snapshot}));
assert.equal((created.programme as unknown as {scenarios?:unknown}).scenarios,undefined);
assert.equal((created.snapshot as unknown as {portalSnapshot?:unknown}).portalSnapshot,undefined);
assert.throws(()=>reviewedPdfProgramme({...base,days:days.map((day)=>day.day===3?{...day,overnightCity:""}:day)},"p2","EMPIND06"),/Day 3.*overnight/);
assert.throws(()=>reviewedPdfProgramme({...base,nights:3},"p3","EMPIND07"),/Duration/);
assert.throws(()=>reviewedPdfProgramme({...base,days:days.slice(0,4)},"p4","EMPIND08"),/All touring days/);
assert.throws(()=>reviewedPdfProgramme({...base,importIdentity:undefined},"p5","EMPIND09"),/recognized CRM quotation-review/);
assert.throws(()=>reviewedPdfProgramme({...base,days:days.map((day)=>day.day===5?{...day,overnightCity:"Indore"}:day)},"p6","EMPIND10"),/Departure day/);
const draftRows=created.programme.routing.map((row)=>({
  day:row.day,from_city:row.from_city,to_city:row.destination_city,
  city_id:row.overnight_city||"", overnight:Boolean(row.overnight_city),program:row.program_text
}));
const savedQuote={
  id:"quote-original",quote_number:"QRY-3010-0429",
  content_hash:"auth-source-hash",status:"Generated",
  brochure_source:{programme_id:created.programme.id},
  draft_snapshot:{query_type:"Brochure",routing:draftRows},
} as unknown as SavedQuote;
const savedVersion={
  id:"original-version",version:1,source_quote_id:savedQuote.id,source_quote_hash:savedQuote.content_hash,
  programme_id:created.programme.id,route_fingerprint:created.snapshot.routingFingerprint,
  status:"Ready for Review",validation_errors:[],scenarios:[],
} as unknown as BrochureVersion;
const linked={...base,programmeId:created.programme.id,routingFingerprint:created.snapshot.routingFingerprint};
const exact=exactSavedBrochuresForPdf(linked,created.programme,[savedQuote],[savedVersion],[]);
assert.equal(exact.length,1);
assert.equal(exact[0].version.id,"original-version");
assert.equal(exactSavedBrochuresForPdf({...linked,importIdentity:"crm-pdf-review:other"},created.programme,[savedQuote],[savedVersion],[]).length,0);
assert.equal(exactSavedBrochuresForPdf(linked,created.programme,[{...savedQuote,status:"Saved"}],[savedVersion],[]).length,0);
assert.equal(exactSavedBrochuresForPdf(linked,created.programme,[savedQuote],[{...savedVersion,source_quote_hash:"wrong"}],[]).length,0);
assert.equal(exactSavedBrochuresForPdf(linked,created.programme,[savedQuote],[{...savedVersion,route_fingerprint:"wrong"}],[]).length,0);
console.log("PASS: PDF city splitting, 4N/5D validated routing, saved master fingerprint, no pricing authority, incomplete days blocked.");
